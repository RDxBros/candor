import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { bullseyeQualifies, explorerProgress, isExplorerClickEligible, knowItAllQualifies, onARollQualifies } from "./badges.ts";

test("Explorer requires all three distinct leans and repeat clicks do not help", () => {
  assert.equal(explorerProgress(["left", "left", "right"]).qualifies, false);
  assert.deepEqual(explorerProgress(["left", "right"]).remaining, ["center"]);
  assert.equal(explorerProgress(["left", "center", "right"]).qualifies, true);
});

test("Bullseye awards for perfect scored rounds and not after one miss", () => {
  assert.equal(bullseyeQualifies({ correct: 3, total: 3, mode: "scored" }), true);
  assert.equal(bullseyeQualifies({ correct: 2, total: 2, mode: "scored" }), true);
  assert.equal(bullseyeQualifies({ correct: 2, total: 3, mode: "scored" }), false);
});

test("practice never qualifies for Bullseye", () => {
  assert.equal(bullseyeQualifies({ correct: 3, total: 3, mode: "practice" }), false);
});

test("non-political source clicks are never eligible for Explorer", () => {
  assert.equal(isExplorerClickEligible(false, "left"), false);
  assert.equal(isExplorerClickEligible(true, "left"), true);
  assert.equal(isExplorerClickEligible(true, undefined), false);
});

test("Know It All requires every answer in a complete scored Fact or Opinion round", () => {
  assert.equal(knowItAllQualifies({ correct: 6, total: 6, expected: 6, mode: "scored" }), true);
  assert.equal(knowItAllQualifies({ correct: 6, total: 6, expected: 6, mode: "practice" }), false);
  assert.equal(knowItAllQualifies({ correct: 2, total: 3, expected: 3, mode: "scored" }), false);
  assert.equal(knowItAllQualifies({ correct: 2, total: 2, expected: 3, mode: "scored" }), false);
  assert.equal(knowItAllQualifies({ correct: 0, total: 0, expected: 0, mode: "scored" }), false);
});

test("On a Roll begins at a three-day streak", () => {
  assert.equal(onARollQualifies(2), false);
  assert.equal(onARollQualifies(3), true);
  assert.equal(onARollQualifies(4), true);
});

test("new awards use the existing one-per-device badge key and scored-only server reads", async () => {
  const [server, factRoute, userRoute, migration, schema] = await Promise.all([
    readFile(new URL("./badges-server.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/fact-opinion/attempts/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/users/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../supabase/badges-know-it-all-on-a-roll.sql", import.meta.url), "utf8"),
    readFile(new URL("../supabase/schema.sql", import.meta.url), "utf8")
  ]);
  assert.match(server, /resolution=ignore-duplicates,return=representation/);
  assert.match(server, /game_type: "eq.fact_opinion", mode: "eq.scored"/);
  assert.match(server, /game_type: "eq.fact_opinion", mode: "eq.scored", select: "is_correct"/);
  assert.match(factRoute, /if \(mode === "scored"\)[\s\S]*evaluateKnowItAllBadge/);
  assert.match(userRoute, /evaluateOnARollBadge\(body.anonymous_id, user.streak_count\)/);
  assert.match(schema, /primary key \(anonymous_id, badge_id\)/);
  assert.match(migration, /'know_it_all', 'on_a_roll'/);
  assert.equal([...migration.matchAll(/on conflict \(anonymous_id, badge_id\) do nothing/g)].length, 2);
  assert.match(migration, /attempts\.mode = 'scored'/);
});

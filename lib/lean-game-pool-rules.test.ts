import assert from "node:assert/strict";
import test from "node:test";
import { isAvailableGameDay, isGameStoryEligible, publishedGameEntries, qualifyingStoryExcerpts } from "./lean-game-pool-rules.ts";
import { buildStoryRound } from "./lean-game-rounds.ts";

test("the shared game pool never includes folders after the active day", () => {
  assert.equal(isAvailableGameDay("day2", "day1"), false);
  assert.equal(isAvailableGameDay("day1", "day2"), true);
  assert.equal(isAvailableGameDay("day2", "day2"), true);
  assert.equal(isAvailableGameDay("day3", "day2"), false);
});

test("published cross-day pool serves an old unplayed story, excludes future days, and skips earlier scored plays", () => {
  const cards = ["day1", "day2", "day3"].flatMap((day) => ["left", "center", "right"].map((lean) => ({
    day, storyId: `${day}-story`, sourceId: `${day}-${lean}`, outlet: `${day}-${lean}`
  })));
  const dayOne = publishedGameEntries(cards, "day1");
  assert.deepEqual(new Set(dayOne.map((card) => card.day)), new Set(["day1"]));
  const dayTwo = publishedGameEntries(cards, "day2");
  assert.deepEqual(new Set(dayTwo.map((card) => card.day)), new Set(["day1", "day2"]));
  const first = buildStoryRound({ cards: dayTwo, playedStoryIds: ["day2-story"], userSeed: "user", currentDay: "day2" });
  assert.deepEqual(new Set(first.round.map((card) => card.storyId)), new Set(["day1-story"]));
  const second = buildStoryRound({ cards: dayTwo, playedStoryIds: ["day1-story"], userSeed: "user", currentDay: "day2" });
  assert.deepEqual(new Set(second.round.map((card) => card.storyId)), new Set(["day2-story"]));
});

test("the shared pool excludes non-comparison, opted-out and non-political stories", () => {
  const valid = { category: "news_&_society", leanComparison: true, sourceCount: 3 };
  assert.equal(isGameStoryEligible(valid), true);
  assert.equal(isGameStoryEligible({ ...valid, leanComparison: false }), false);
  assert.equal(isGameStoryEligible({ ...valid, gameEligible: false }), false);
  assert.equal(isGameStoryEligible({ ...valid, category: "technology" }), false);
  assert.equal(isGameStoryEligible({ ...valid, sourceCount: 2 }), false);
});

test("stories qualify with three or two usable excerpts but not one", () => {
  assert.equal(qualifyingStoryExcerpts([1, 2, 3]).length, 3);
  assert.equal(qualifyingStoryExcerpts([1, 2]).length, 2);
  assert.equal(qualifyingStoryExcerpts([1]).length, 0);
});

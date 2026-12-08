import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { gameCardPassage, gamePassageQuality, gameStoryTitle } from "./lean-game-presentation.ts";
import { resolveGameContent } from "./game-content.ts";

test("feed game cards use the full description without the outlet headline", () => {
  const passage = gameCardPassage({
    excerpt: "Supreme Court to weigh Arizona's proof-of-citizenship requirements for voting. The Supreme Court is poised to hear oral arguments in a case about Arizona's election rules. State officials defended the requirements before the hearing.",
    feed_provenance: { url: "https://example.com" }
  }, "Arizona's election rules");
  assert.equal(passage, "The Supreme Court is poised to hear oral arguments in a case about Arizona's election rules. State officials defended the requirements before the hearing.");
  assert.equal(gamePassageQuality(passage), null);
});

test("legacy article cards keep the clue and add the lead only when the clue lacks context", () => {
  const passage = gameCardPassage({ excerpt: "Officials met on Monday after the police shooting drew protests across the city. That account, however, raised more questions than answers. A later hearing covered unrelated charges." }, "That account, however, raised more questions than answers.");
  assert.equal(passage, "Officials met on Monday after the police shooting drew protests across the city. That account, however, raised more questions than answers.");
  const standalone = gameCardPassage({ excerpt: "Officials met on Monday. The mayor called for a pause in enforcement after the shooting and city officials requested a federal review. A later hearing covered unrelated charges." }, "The mayor called for a pause in enforcement after the shooting and city officials requested a federal review.");
  assert.equal(standalone, "The mayor called for a pause in enforcement after the shooting and city officials requested a federal review.");
  const abbreviatedLead = gameCardPassage({ excerpt: "U.S. Homeland Security Secretary Markwayne Mullin discussed the ICE shooting with Gov. Hochul on Thursday. That account raised questions about the federal response. The next day brought another briefing." }, "That account raised questions about the federal response.");
  assert.equal(abbreviatedLead, "U.S. Homeland Security Secretary Markwayne Mullin discussed the ICE shooting with Gov. Hochul on Thursday. That account raised questions about the federal response.");
});

test("short or contextless descriptions are not game-ready", () => {
  assert.equal(gamePassageQuality("The vote passed."), "too-short");
  assert.equal(gamePassageQuality("He said it would go ahead after the meeting, but they did not explain the reason or identify the people involved."), "unclear-subject");
  assert.equal(gamePassageQuality("Mayor Jordan said the council would vote again after Tuesday's hearing, while city officials reviewed the proposed changes."), null);
  assert.equal(gamePassageQuality("Tim Teter said he heard the news from Jensen Huang before speaking to lawmakers about the testimony and the discussion.", ["alleged Chinese spy"]), "missing-clue");
});

test("neutral headline takes priority over the original story headline", () => {
  assert.equal(gameStoryTitle("Supreme Court Hears Arguments on Arizona Voting Laws", "Outlet's charged headline"), "Supreme Court Hears Arguments on Arizona Voting Laws");
  assert.equal(gameStoryTitle(undefined, "Original story headline"), "Original story headline");
});

test("day4's New York Post card cannot enter the game when its clue is only in the stripped headline", async () => {
  const input = JSON.parse(await readFile(new URL("../stories/day4/news_&_society/002.json", import.meta.url), "utf8"));
  const output = JSON.parse(await readFile(new URL("../stories/day4/news_&_society/002_output.json", import.meta.url), "utf8"));
  const source = input.sources.find((item: { outlet: string }) => item.outlet === "New York Post");
  const keyword = output.generated.keywords.find((item: { source_name: string }) => item.source_name === "New York Post");
  const resolved = resolveGameContent({ keyword, outlet: source.outlet, sourceExcerpt: source.excerpt });
  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;
  const description = gameCardPassage(source, resolved.gameExcerpt);
  assert.equal(description.startsWith("Nvidia lawyer told"), false);
  assert.equal(gamePassageQuality(description, resolved.terms), "missing-clue");
});

test("lean explanation is a single sheet instead of repeated card attribution", async () => {
  const game = await readFile(new URL("../components/lean-guessing-game.tsx", import.meta.url), "utf8");
  const entry = await readFile(new URL("../components/lean-game-entry.tsx", import.meta.url), "utf8");
  assert.equal(game.includes("AllSidesAttribution"), false);
  assert.match(game, /<LeanRatingInfo dark\s*\/>/);
  assert.match(game, /revealed \? <LeanRatingInfo/);
  assert.match(entry, /<LeanRatingInfo\s*\/>/);
});

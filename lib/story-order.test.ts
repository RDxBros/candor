import assert from "node:assert/strict";
import test from "node:test";
import { compareStoriesForDigest } from "./story-order.ts";

test("generated News is ordered by distinct-outlet coverage, highest first", () => {
  const stories = [
    { category: "news_&_society", headline: "A", coverage_count: 2 },
    { category: "news_&_society", headline: "B", coverage_count: 7 },
    { category: "news_&_society", headline: "C", coverage_count: 4 }
  ];
  assert.deepEqual(stories.sort(compareStoriesForDigest).map((story) => story.headline), ["B", "C", "A"]);
});

test("legacy stories without coverage_count keep alphabetical ordering", () => {
  const stories = [{ category: "news_&_society", headline: "Z" }, { category: "news_&_society", headline: "A" }];
  assert.deepEqual(stories.sort(compareStoriesForDigest).map((story) => story.headline), ["A", "Z"]);
});

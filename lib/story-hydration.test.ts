import assert from "node:assert/strict";
import test from "node:test";
import { hydrateStoryData } from "./story-hydration.ts";

const legacy = { id: "one", date: "2026-12-05", topics: ["technology"], lean_comparison: false,
  headline: "A story", sources: [{ source_id: "one", outlet: "Main", excerpt: "An excerpt", url: "https://example.org/main" },
    { source_id: "two", outlet: "Second", excerpt: "Another", url: "https://example.org/second" }] };

test("legacy story hydrates without a More coverage section", () => {
  const story = hydrateStoryData(legacy, "technology", null, "fallback");
  assert.equal(story.headline, "A story");
  assert.equal(story.more_coverage, undefined);
  assert.equal(story.sources.length, 2);
});

test("story hydration drops invalid, duplicate, main-source, and excess coverage links", () => {
  const story = hydrateStoryData({ ...legacy, more_coverage: [
    { outlet: "Main", url: "https://example.org/main" },
    { outlet: "Unsafe", url: "http://example.org/unsafe" },
    ...Array.from({ length: 7 }, (_, index) => ({ outlet: `Extra ${index}`, url: `https://example.org/extra-${index}` })),
    { outlet: "Duplicate", url: "https://example.org/extra-0" }
  ] }, "technology", null, "fallback");
  assert.equal(story.more_coverage?.length, 6);
  assert.equal(story.more_coverage?.[0].outlet, "Extra 0");
  assert.equal(story.sources.length, 2);
});

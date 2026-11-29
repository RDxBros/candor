import assert from "node:assert/strict";
import test from "node:test";
import { completionDateLabel, completionStoryDisplay, freezeAvailabilityLine } from "./completion-presentation.ts";

test("completion hides the freeze line when none are available", () => {
  assert.equal(freezeAvailabilityLine(0), null);
});

test("completion shows the available freeze count", () => {
  assert.equal(freezeAvailabilityLine(1), "1 freeze available");
  assert.equal(freezeAvailabilityLine(2), "2 freezes available");
});

test("completion card uses the existing local date and caps its check tiles", () => {
  assert.equal(completionDateLabel("2026-11-29"), "Nov 29");
  assert.deepEqual(completionStoryDisplay(1), { headline: "1 story read", checks: 1, remaining: 0 });
  assert.deepEqual(completionStoryDisplay(6), { headline: "6 stories read", checks: 6, remaining: 0 });
  assert.deepEqual(completionStoryDisplay(13), { headline: "13 stories read", checks: 12, remaining: 1 });
});

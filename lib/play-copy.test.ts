import assert from "node:assert/strict";
import test from "node:test";
import { factOpinionScoreLine } from "./play-copy.ts";

test("Fact or Opinion score lines use the shared percentage thresholds", () => {
  assert.equal(factOpinionScoreLine(6, 6), "Bullseye.");
  assert.equal(factOpinionScoreLine(5, 6), "Sharp eye.");
  assert.equal(factOpinionScoreLine(4, 6), "Sharp eye.");
  assert.equal(factOpinionScoreLine(3, 6), "They're sneaky.");
  assert.equal(factOpinionScoreLine(2, 6), "Tricky one.");
  assert.equal(factOpinionScoreLine(0, 6), "Tricky one.");
});

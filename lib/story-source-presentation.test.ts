import assert from "node:assert/strict";
import test from "node:test";
import { showLeanMetadata } from "./story-source-presentation.ts";

test("lean chips and AllSides attribution require an actual rated comparison", () => {
  assert.equal(showLeanMetadata(true, [{ bias_label: "left" }]), true);
  assert.equal(showLeanMetadata(false, [{ bias_label: "left" }]), false);
  assert.equal(showLeanMetadata(false, [{}, {}]), false);
  assert.equal(showLeanMetadata(true, [{}, {}]), false);
});

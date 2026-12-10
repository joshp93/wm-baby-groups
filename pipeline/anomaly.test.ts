import assert from "node:assert/strict";
import test from "node:test";
import { isSignificantDrop } from "./anomaly";

test("ignores the first run, when there is nothing to compare", () => {
  assert.equal(isSignificantDrop(0, 0), false);
  assert.equal(isSignificantDrop(0, 120), false);
});

test("ignores small movements", () => {
  assert.equal(isSignificantDrop(125, 124), false);
  assert.equal(isSignificantDrop(125, 101), false);
});

test("flags a drop of 20% or more", () => {
  assert.equal(isSignificantDrop(125, 99), true);
  assert.equal(isSignificantDrop(125, 0), true);
});

test("never flags growth", () => {
  assert.equal(isSignificantDrop(100, 140), false);
});

test("honours a custom threshold", () => {
  assert.equal(isSignificantDrop(100, 60, 0.5), false);
  assert.equal(isSignificantDrop(100, 40, 0.5), true);
});

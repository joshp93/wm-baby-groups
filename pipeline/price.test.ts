import assert from "node:assert/strict";
import test from "node:test";
import { UNSTATED_PRICE, priceFor } from "./price";

test("falls back to not stated when nothing is printed", () => {
  assert.deepEqual(priceFor(null), UNSTATED_PRICE);
  assert.deepEqual(priceFor(undefined), UNSTATED_PRICE);
  assert.deepEqual(priceFor({ label: "   ", isFree: false }), UNSTATED_PRICE);
});

test("keeps a price read from the source", () => {
  const price = { label: "Free", isFree: true };
  assert.equal(priceFor(price), price);
  assert.deepEqual(priceFor({ label: "£3 per child", isFree: false }), {
    label: "£3 per child",
    isFree: false,
  });
});

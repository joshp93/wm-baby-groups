import assert from "node:assert/strict";
import test from "node:test";
import { sourceIdFromName } from "./sources";

test("builds a slug from a source name", () => {
  assert.equal(sourceIdFromName("Changes Activities"), "changes-activities");
  assert.equal(
    sourceIdFromName("  New Beginnings Community  "),
    "new-beginnings-community",
  );
});

test("strips punctuation and caps the length", () => {
  assert.equal(sourceIdFromName("Baby & Toddler: Smethwick!"), "baby-toddler-smethwick");
  assert.ok(sourceIdFromName("x".repeat(80)).length <= 48);
});

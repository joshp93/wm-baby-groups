import assert from "node:assert/strict";
import test from "node:test";
import { isChangesProgramme } from "./new-beginnings";

test("recognises Sandwell Changes programme sessions", () => {
  assert.equal(isChangesProgramme("Little Chefs (Sandwell Changes Programme)"), true);
  assert.equal(isChangesProgramme("Messy Play (sandwell changes programme)"), true);
});

test("keeps the hub's own sessions", () => {
  assert.equal(isChangesProgramme("Little Fish Baby & Toddler Group"), false);
  assert.equal(isChangesProgramme("Baby and Parent Session"), false);
});

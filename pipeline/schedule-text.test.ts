import assert from "node:assert/strict";
import test from "node:test";
import { parseDaysAndTimes } from "./schedule-text";

test("reads a single day and time range", () => {
  const parsed = parseDaysAndTimes("Wednesday 2.00 to 3.15");
  assert.ok(parsed);
  assert.deepEqual(parsed.slots, [{ days: ["WE"], start: "14:00", end: "15:15" }]);
  assert.equal(parsed.ambiguous, false);
  assert.equal(parsed.termTimeOnly, false);
});

test("reads two days sharing one time range", () => {
  const parsed = parseDaysAndTimes("Tuesday, Thursday 10.00 to 11.30");
  assert.ok(parsed);
  assert.equal(parsed.slots.length, 1);
  assert.deepEqual(parsed.slots[0].days, ["TU", "TH"]);
  assert.equal(parsed.slots[0].start, "10:00");
  assert.equal(parsed.ambiguous, false);
});

test("flags two ranges as ambiguous rather than pairing them silently", () => {
  const parsed = parseDaysAndTimes("Tuesday, Thursday 10.00 to 11.30, 1.00 to 2:30");
  assert.ok(parsed);
  assert.equal(parsed.slots.length, 2);
  assert.equal(parsed.ambiguous, true);
  assert.deepEqual(parsed.slots[0], {
    days: ["TU", "TH"],
    start: "10:00",
    end: "11:30",
  });
  assert.deepEqual(parsed.slots[1], {
    days: ["TU", "TH"],
    start: "13:00",
    end: "14:30",
  });
});

test("handles plural day names, am/pm suffixes and term time", () => {
  const parsed = parseDaysAndTimes(
    "Tuesdays during term time 10.00 a.m. to 11.30 a.m.",
  );
  assert.ok(parsed);
  assert.deepEqual(parsed.slots[0].days, ["TU"]);
  assert.equal(parsed.slots[0].start, "10:00");
  assert.equal(parsed.slots[0].end, "11:30");
  assert.equal(parsed.termTimeOnly, true);
  assert.equal(parsed.ambiguous, false);
});

test("treats a bare early hour as afternoon", () => {
  const parsed = parseDaysAndTimes("Monday 1.00 to 2.30");
  assert.ok(parsed);
  assert.equal(parsed.slots[0].start, "13:00");
  assert.equal(parsed.slots[0].end, "14:30");
});

test("returns null when there is no time range", () => {
  assert.equal(parseDaysAndTimes(""), null);
  assert.equal(parseDaysAndTimes("see website"), null);
});

test("flags a time range with no day", () => {
  const parsed = parseDaysAndTimes("10.00 to 11.30");
  assert.ok(parsed);
  assert.deepEqual(parsed.slots[0].days, []);
  assert.equal(parsed.ambiguous, true);
});

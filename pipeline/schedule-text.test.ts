import assert from "node:assert/strict";
import test from "node:test";
import { parseDaysAndTimes } from "./schedule-text";

test("reads a single day and time range", () => {
  const parsed = parseDaysAndTimes("Wednesday 2.00 to 3.15");
  assert.ok(parsed);
  assert.deepEqual(parsed.days, ["WE"]);
  assert.deepEqual(parsed.slots, [{ start: "14:00", end: "15:15" }]);
  assert.equal(parsed.ambiguous, false);
  assert.equal(parsed.termTimeOnly, false);
});

test("reads two days sharing one time range", () => {
  const parsed = parseDaysAndTimes("Tuesday, Thursday 10.00 to 11.30");
  assert.ok(parsed);
  assert.deepEqual(parsed.days, ["TU", "TH"]);
  assert.deepEqual(parsed.slots, [{ start: "10:00", end: "11:30" }]);
  assert.equal(parsed.ambiguous, false);
});

test("treats non-overlapping ranges as sessions later in the same day", () => {
  const parsed = parseDaysAndTimes("Tuesday, Thursday 10.00 to 11.30, 1.00 to 2:30");
  assert.ok(parsed);
  assert.deepEqual(parsed.days, ["TU", "TH"]);
  assert.deepEqual(parsed.slots, [
    { start: "10:00", end: "11:30" },
    { start: "13:00", end: "14:30" },
  ]);
  assert.equal(parsed.ambiguous, false);
});

test("flags overlapping ranges, which cannot be a sequence of sessions", () => {
  const parsed = parseDaysAndTimes("Wednesday 10.00 to 12.00, 11.00 to 13.00");
  assert.ok(parsed);
  assert.equal(parsed.slots.length, 2);
  assert.equal(parsed.ambiguous, true);
});

test("handles plural day names, am/pm suffixes and term time", () => {
  const parsed = parseDaysAndTimes(
    "Tuesdays during term time 10.00 a.m. to 11.30 a.m.",
  );
  assert.ok(parsed);
  assert.deepEqual(parsed.days, ["TU"]);
  assert.deepEqual(parsed.slots, [{ start: "10:00", end: "11:30" }]);
  assert.equal(parsed.termTimeOnly, true);
  assert.equal(parsed.ambiguous, false);
});

test("treats a bare early hour as afternoon", () => {
  const parsed = parseDaysAndTimes("Monday 1.00 to 2.30");
  assert.ok(parsed);
  assert.deepEqual(parsed.slots, [{ start: "13:00", end: "14:30" }]);
});

test("sorts slots by start time", () => {
  const parsed = parseDaysAndTimes("Friday 1.00 to 2.00, 9.30 to 11.00");
  assert.ok(parsed);
  assert.deepEqual(parsed.slots, [
    { start: "09:30", end: "11:00" },
    { start: "13:00", end: "14:00" },
  ]);
});

test("returns null when there is no time range", () => {
  assert.equal(parseDaysAndTimes(""), null);
  assert.equal(parseDaysAndTimes("see website"), null);
});

test("flags a time range with no day", () => {
  const parsed = parseDaysAndTimes("10.00 to 11.30");
  assert.ok(parsed);
  assert.deepEqual(parsed.days, []);
  assert.equal(parsed.ambiguous, true);
});

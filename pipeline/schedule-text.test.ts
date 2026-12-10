import assert from "node:assert/strict";
import test from "node:test";
import { parseDaysAndTimes, type ParsedSchedule } from "./schedule-text";

/**
 * Returns the slots for a day, whichever shape the parser produced.
 *
 * @param parsed Parsed schedule.
 * @param day Weekday code.
 * @returns Slots for that day.
 */
function slotsFor(parsed: ParsedSchedule, day: string) {
  return parsed.slotsByDay?.[day] ?? parsed.slots ?? [];
}

test("reads a single day and time range", () => {
  const parsed = parseDaysAndTimes("Wednesday 2.00 to 3.15");
  assert.ok(parsed);
  assert.deepEqual(parsed.days, ["WE"]);
  assert.deepEqual(slotsFor(parsed, "WE"), [{ start: "14:00", end: "15:15" }]);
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

test("treats several ranges on one day as repeated sessions", () => {
  const parsed = parseDaysAndTimes("Wednesday 10.00 to 12.00, 1.00 to 2.30");
  assert.ok(parsed);
  assert.deepEqual(parsed.days, ["WE"]);
  assert.deepEqual(slotsFor(parsed, "WE"), [
    { start: "10:00", end: "12:00" },
    { start: "13:00", end: "14:30" },
  ]);
  assert.equal(parsed.ambiguous, false);
});

test("keeps different times on different days apart", () => {
  const parsed = parseDaysAndTimes(
    "Wednesday 9.30 to 11.30, 1.00 to 2.00, Thursday 9.30 to 11.30, 12.30 to 2.30",
  );
  assert.ok(parsed);
  assert.deepEqual(parsed.days, ["WE", "TH"]);
  assert.deepEqual(slotsFor(parsed, "WE"), [
    { start: "09:30", end: "11:30" },
    { start: "13:00", end: "14:00" },
  ]);
  assert.deepEqual(slotsFor(parsed, "TH"), [
    { start: "09:30", end: "11:30" },
    { start: "12:30", end: "14:30" },
  ]);
  assert.equal(parsed.ambiguous, false);
});

test("pairs a list of days with an equal list of ranges", () => {
  const parsed = parseDaysAndTimes(
    "Monday, Tuesday, Wednesday 9.30 to 11.00, 9.30 to 11.30, 9.30 to 11.30",
  );
  assert.ok(parsed);
  assert.deepEqual(parsed.days, ["MO", "TU", "WE"]);
  assert.deepEqual(slotsFor(parsed, "MO"), [{ start: "09:30", end: "11:00" }]);
  assert.deepEqual(slotsFor(parsed, "TU"), [{ start: "09:30", end: "11:30" }]);
  assert.deepEqual(slotsFor(parsed, "WE"), [{ start: "09:30", end: "11:30" }]);
  assert.equal(parsed.ambiguous, false);
});

test("flags overlapping ranges on the same day", () => {
  const parsed = parseDaysAndTimes("Wednesday 10.00 to 12.00, 11.00 to 13.00");
  assert.ok(parsed);
  assert.equal(parsed.ambiguous, true);
});

test("handles plural day names, am/pm suffixes and term time", () => {
  const parsed = parseDaysAndTimes(
    "Tuesdays during term time 10.00 a.m. to 11.30 a.m.",
  );
  assert.ok(parsed);
  assert.deepEqual(parsed.days, ["TU"]);
  assert.deepEqual(slotsFor(parsed, "TU"), [{ start: "10:00", end: "11:30" }]);
  assert.equal(parsed.termTimeOnly, true);
  assert.equal(parsed.ambiguous, false);
});

test("treats a bare early hour as afternoon", () => {
  const parsed = parseDaysAndTimes("Monday 1.00 to 2.30");
  assert.ok(parsed);
  assert.deepEqual(slotsFor(parsed, "MO"), [{ start: "13:00", end: "14:30" }]);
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

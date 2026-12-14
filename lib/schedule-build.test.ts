import assert from "node:assert/strict";
import test from "node:test";
import { buildMonthlySchedule } from "./schedule-build";
import { describeSchedule, expandSchedule } from "./schedule";

const JANUARY = new Date(Date.UTC(2027, 0, 1));

test("builds a monthly nth-weekday rule", () => {
  const schedule = buildMonthlySchedule(
    { start: "09:30", end: "11:15", nth: 2, weekday: "FR" },
    JANUARY,
  );

  assert.ok(schedule);
  assert.equal(schedule.rrule, "FREQ=MONTHLY;BYDAY=2FR");
  assert.equal(schedule.dtstart, "2027-01-08T09:30");
  assert.equal(schedule.durationMins, 105);
});

test("builds a monthly day-of-month rule and skips short months", () => {
  const schedule = buildMonthlySchedule(
    { start: "10:00", end: "11:00", day: 31 },
    JANUARY,
  );

  assert.ok(schedule);
  assert.equal(schedule.rrule, "FREQ=MONTHLY;BYMONTHDAY=31");
  assert.equal(schedule.dtstart, "2027-01-31T10:00");
});

test("expands a monthly rule into the right dates", () => {
  const schedule = buildMonthlySchedule(
    { start: "09:30", end: "11:15", nth: 2, weekday: "FR" },
    JANUARY,
  );
  assert.ok(schedule);

  const sessions = expandSchedule(
    schedule,
    new Date(Date.UTC(2027, 0, 1)),
    new Date(Date.UTC(2027, 3, 1)),
  );

  assert.deepEqual(
    sessions.map((session) => session.start.toISOString()),
    [
      "2027-01-08T09:30:00.000Z",
      "2027-02-12T09:30:00.000Z",
      "2027-03-12T09:30:00.000Z",
    ],
  );
});

test("describes a monthly nth-weekday schedule", () => {
  const schedule = buildMonthlySchedule(
    { start: "09:30", end: "11:15", nth: 2, weekday: "FR" },
    JANUARY,
  );
  assert.ok(schedule);
  assert.equal(describeSchedule(schedule), "Monthly on the second Friday, 09:30–11:15");
});

test("describes a monthly day-of-month schedule", () => {
  const schedule = buildMonthlySchedule(
    { start: "10:00", end: "11:00", day: 31 },
    JANUARY,
  );
  assert.ok(schedule);
  assert.equal(describeSchedule(schedule), "Monthly on the 31st, 10:00–11:00");
});

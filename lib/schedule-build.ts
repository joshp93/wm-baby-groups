import type { Schedule } from "./schema";

const DAY_NUMBER: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

interface Slot {
  start: string;
  end?: string;
}

/**
 * Converts `HH:MM` to minutes from midnight.
 *
 * @param value 24-hour time.
 * @returns Minutes from midnight, or null when malformed.
 */
function minutesOf(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * Formats a date as the wall-clock `dtstart` the schema expects.
 *
 * @param date Date to format.
 * @returns `yyyy-mm-ddThh:mm`.
 */
function toDtstart(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`
  );
}

/**
 * Validates a day's slots, returning null when any is unusable.
 *
 * @param slots Slots for one day.
 * @returns The slots, sorted by start time, or null.
 */
function validSlots(slots: Slot[]): Slot[] | null {
  const result: Slot[] = [];

  for (const slot of slots) {
    const start = minutesOf(slot.start);
    if (start === null) return null;
    const end = slot.end ? minutesOf(slot.end) : null;
    result.push(
      end !== null && end > start
        ? { start: slot.start, end: slot.end }
        : { start: slot.start },
    );
  }

  if (result.length === 0) return null;
  return result.sort((a, b) => a.start.localeCompare(b.start));
}

/**
 * Builds a recurring schedule from the days and times read out of a source.
 *
 * `dtstart` is set to the next occurrence of the first listed day, at its first
 * slot. Uniform days collapse into `slots`; days that differ keep their own
 * times in `slotsByDay`.
 *
 * @param input Days and their slots, plus the term-time flag.
 * @param from Reference date, defaults to now.
 * @returns A schedule, or null when the times are unusable.
 */
export function buildSchedule(
  input: {
    days: string[];
    slots?: Slot[];
    slotsByDay?: Record<string, Slot[]>;
    termTimeOnly: boolean;
  },
  from: Date = new Date(),
): Schedule | null {
  const days = input.days.filter((day) => day in DAY_NUMBER);
  if (days.length === 0) return null;

  const perDay: Record<string, Slot[]> = {};
  for (const day of days) {
    const source = input.slotsByDay?.[day] ?? input.slots ?? [];
    const validated = validSlots(source);
    if (!validated) return null;
    perDay[day] = validated;
  }

  const first = perDay[days[0]][0];
  const firstStart = minutesOf(first.start);
  const firstEnd = first.end ? minutesOf(first.end) : null;
  const durationMins =
    firstStart !== null && firstEnd !== null && firstEnd > firstStart
      ? firstEnd - firstStart
      : undefined;

  const today = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()),
  );
  const target = DAY_NUMBER[days[0]];
  const delta = (target - today.getUTCDay() + 7) % 7;
  const startDate = new Date(today.getTime() + delta * 86_400_000);
  const startMinutes = firstStart ?? 0;
  startDate.setUTCHours(
    Math.floor(startMinutes / 60),
    startMinutes % 60,
    0,
    0,
  );

  const signature = (day: string) => JSON.stringify(perDay[day]);
  const uniform = days.every((day) => signature(day) === signature(days[0]));

  return {
    kind: "recurring",
    rrule: `FREQ=WEEKLY;BYDAY=${days.join(",")}`,
    dtstart: toDtstart(startDate),
    ...(durationMins !== undefined ? { durationMins } : {}),
    timezone: "Europe/London",
    ...(input.termTimeOnly ? { termTimeOnly: true } : {}),
    ...(uniform
      ? perDay[days[0]].length > 1
        ? { slots: perDay[days[0]] }
        : {}
      : { slotsByDay: perDay }),
  };
}

/**
 * Builds a one-off session from an explicit date and time.
 *
 * @param dtstart Wall-clock start, `yyyy-mm-ddThh:mm`.
 * @param durationMins Session length in minutes, or undefined when unknown.
 * @returns A one-off schedule.
 */
export function buildOneOffSchedule(
  dtstart: string,
  durationMins?: number | null,
): Schedule {
  return {
    kind: "oneoff",
    dtstart,
    ...(durationMins && durationMins > 0
      ? { durationMins: Math.max(1, Math.round(durationMins)) }
      : {}),
    timezone: "Europe/London",
  };
}

export interface MonthlyInput {
  start: string;
  /** Omitted when the source gives no end time or duration. */
  end?: string;
  /** 1–5 when the session is the nth weekday of the month. */
  nth?: number;
  /** Weekday code used with `nth`. */
  weekday?: string;
  /** Day of the month when the session is not tied to a weekday. */
  day?: number;
  termTimeOnly?: boolean;
}

/**
 * Finds the next date matching a monthly rule.
 *
 * @param input Monthly rule.
 * @param from Reference instant.
 * @returns The next matching date at the rule's start time, or null.
 */
function nextMonthlyStart(input: MonthlyInput, from: Date): Date | null {
  const startMinutes = minutesOf(input.start);
  if (startMinutes === null) return null;

  const targetDay = input.weekday ? DAY_NUMBER[input.weekday] : null;
  const nth = input.nth ?? 1;

  for (let offset = 0; offset < 24; offset += 1) {
    const monthStart = new Date(
      Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + offset, 1),
    );
    let candidate: Date | null = null;

    if (targetDay !== null) {
      const firstWeekday = monthStart.getUTCDay();
      const dayOffset = (targetDay - firstWeekday + 7) % 7 + (nth - 1) * 7;
      candidate = new Date(monthStart.getTime() + dayOffset * 86_400_000);
    } else if (input.day) {
      candidate = new Date(monthStart.getTime() + (input.day - 1) * 86_400_000);
      if (candidate.getUTCMonth() !== monthStart.getUTCMonth()) continue;
    }

    if (!candidate) return null;
    candidate.setUTCHours(
      Math.floor(startMinutes / 60),
      startMinutes % 60,
      0,
      0,
    );

    if (candidate > from) return candidate;
  }

  return null;
}

/**
 * Builds a monthly schedule: the nth weekday of the month, or a fixed day.
 *
 * @param input Monthly rule and times.
 * @param from Reference date, defaults to now.
 * @returns A schedule, or null when the rule or times are unusable.
 */
export function buildMonthlySchedule(
  input: MonthlyInput,
  from: Date = new Date(),
): Schedule | null {
  const startMinutes = minutesOf(input.start);
  if (startMinutes === null) return null;
  const endMinutes = input.end ? minutesOf(input.end) : null;
  if (!input.weekday && !input.day) return null;
  if (input.weekday && !(input.weekday in DAY_NUMBER)) return null;

  const start = nextMonthlyStart(input, from);
  if (!start) return null;

  const rrule = input.weekday
    ? `FREQ=MONTHLY;BYDAY=${input.nth ?? 1}${input.weekday}`
    : `FREQ=MONTHLY;BYMONTHDAY=${input.day}`;
  const durationMins =
    endMinutes !== null && endMinutes > startMinutes
      ? endMinutes - startMinutes
      : undefined;

  return {
    kind: "recurring",
    rrule,
    dtstart: toDtstart(start),
    ...(durationMins !== undefined ? { durationMins } : {}),
    timezone: "Europe/London",
    ...(input.termTimeOnly ? { termTimeOnly: true } : {}),
  };
}

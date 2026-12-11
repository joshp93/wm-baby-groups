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
  end: string;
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
    const end = minutesOf(slot.end);
    if (start === null || end === null || end <= start) return null;
    result.push({ start: slot.start, end: slot.end });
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
  const durationMins = (minutesOf(first.end) ?? 0) - (minutesOf(first.start) ?? 0);

  const today = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()),
  );
  const target = DAY_NUMBER[days[0]];
  const delta = (target - today.getUTCDay() + 7) % 7;
  const startDate = new Date(today.getTime() + delta * 86_400_000);
  const startMinutes = minutesOf(first.start) ?? 0;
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
    durationMins,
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
 * @param durationMins Session length in minutes.
 * @returns A one-off schedule.
 */
export function buildOneOffSchedule(
  dtstart: string,
  durationMins: number,
): Schedule {
  return {
    kind: "oneoff",
    dtstart,
    durationMins: Math.max(1, Math.round(durationMins)),
    timezone: "Europe/London",
  };
}

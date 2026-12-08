import type { Schedule } from "../lib/schema";

const DAY_NUMBER: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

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
 * Builds a recurring schedule from the days and times read out of a source.
 *
 * `dtstart` is set to the next occurrence of the first listed day, so the
 * expansion in `lib/schedule.ts` starts from a real date.
 *
 * @param input Days, start and end times and the term-time flag.
 * @param from Reference date, defaults to now.
 * @returns A schedule, or null when the times are unusable.
 */
export function buildSchedule(
  input: {
    days: string[];
    start: string;
    end: string;
    termTimeOnly: boolean;
  },
  from: Date = new Date(),
): Schedule | null {
  const days = input.days.filter((day) => day in DAY_NUMBER);
  if (days.length === 0) return null;

  const startMinutes = minutesOf(input.start);
  const endMinutes = minutesOf(input.end);
  if (startMinutes === null || endMinutes === null) return null;

  const durationMins = (endMinutes - startMinutes + 1440) % 1440;
  if (durationMins === 0) return null;

  const today = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()),
  );
  const target = DAY_NUMBER[days[0]];
  const delta = (target - today.getUTCDay() + 7) % 7;
  const startDate = new Date(today.getTime() + delta * 86_400_000);
  startDate.setUTCHours(
    Math.floor(startMinutes / 60),
    startMinutes % 60,
    0,
    0,
  );

  return {
    kind: "recurring",
    rrule: `FREQ=WEEKLY;BYDAY=${days.join(",")}`,
    dtstart: toDtstart(startDate),
    durationMins,
    timezone: "Europe/London",
    ...(input.termTimeOnly ? { termTimeOnly: true } : {}),
  };
}

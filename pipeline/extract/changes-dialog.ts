export interface ChangesSession {
  title: string;
  /** `yyyy-mm-dd`, from the modal's "Full details" line. */
  date: string;
  start: string;
  end: string;
  venueName: string;
  addressLines: string[];
  postcode: string;
  description: string;
  ages: { minMonths: number; maxMonths: number } | null;
}

const MONTHS: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

const DATE_PATTERN =
  /Full details\s*»?\s*([A-Za-z]+),?\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/;
const POSTCODE_PATTERN = /\b([A-Z]{1,2}\d{1,2}[A-Z]?)\s?(\d[A-Z]{2})\b/;

const MERIDIEM = "(am|pm|a\\.m\\.|p\\.m\\.|noon|midnight)";
const TIME_RANGE_PATTERN = new RegExp(
  `(\\d{1,2})(?::(\\d{2}))?\\s*${MERIDIEM}?\\s*[-–—]\\s*(\\d{1,2})(?::(\\d{2}))?\\s*${MERIDIEM}?`,
  "gi",
);

/** A range longer than this is a misread, not a session. */
const MAX_RANGE_MINUTES = 12 * 60;

type Meridiem = "am" | "pm" | "noon" | "midnight";

export interface TimeRange {
  /** `HH:MM`, 24-hour. */
  start: string;
  /** `HH:MM`, 24-hour. */
  end: string;
  /** Offset of the matched text in the input. */
  index: number;
  /** The matched text. */
  text: string;
}

/**
 * Normalises the several ways the site writes am/pm.
 *
 * @param value Captured meridiem.
 * @returns The meridiem, or null when absent.
 */
function normaliseMeridiem(value: string | undefined): Meridiem | null {
  if (!value) return null;

  const text = value.toLowerCase().replace(/\./g, "");
  if (text === "noon") return "noon";
  if (text === "midnight") return "midnight";
  return text === "am" ? "am" : "pm";
}

/**
 * Lists the 24-hour readings a clock time can have.
 *
 * A time without am/pm is ambiguous, so both readings are offered and the
 * caller keeps the one that makes a sensible range.
 *
 * @param hour Hour as printed.
 * @param minute Minute as printed.
 * @param meridiem Printed meridiem, if any.
 * @returns Candidate minutes since midnight.
 */
function minuteCandidates(
  hour: number,
  minute: number,
  meridiem: Meridiem | null,
): number[] {
  if (hour > 23 || minute > 59) return [];
  if (meridiem === "noon") return [12 * 60 + minute];
  if (meridiem === "midnight") return [minute];
  if (meridiem === "am") return [(hour % 12) * 60 + minute];
  if (meridiem === "pm") return [((hour % 12) + 12) * 60 + minute];

  // 12 without am/pm is read as midday; anything above 12 is already 24-hour.
  if (hour === 12) return [12 * 60 + minute];
  if (hour > 12) return [hour * 60 + minute];

  return [hour * 60 + minute, (hour + 12) * 60 + minute];
}

/**
 * Formats minutes since midnight as `HH:MM`.
 *
 * @param minutes Minutes since midnight.
 * @returns The clock time.
 */
function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

/**
 * Turns a time-range match into a `HH:MM` pair.
 *
 * @param match Regex match with hours, minutes and meridiems.
 * @returns The range, or null when no reading forms a sensible duration.
 */
function rangeFromMatch(match: RegExpExecArray): TimeRange | null {
  const starts = minuteCandidates(
    Number(match[1]),
    Number(match[2] ?? 0),
    normaliseMeridiem(match[3]),
  );
  const ends = minuteCandidates(
    Number(match[4]),
    Number(match[5] ?? 0),
    normaliseMeridiem(match[6]),
  );

  let best: { start: number; end: number } | null = null;

  for (const start of starts) {
    for (const end of ends) {
      const duration = end - start;
      if (duration <= 0 || duration > MAX_RANGE_MINUTES) continue;
      if (!best || duration < best.end - best.start) best = { start, end };
    }
  }

  if (!best) return null;

  return {
    start: formatMinutes(best.start),
    end: formatMinutes(best.end),
    index: match.index,
    text: match[0],
  };
}

/**
 * Reads the first session time in a dialog, accepting 24-hour and 12-hour
 * forms such as `13:15 - 14:00`, `5pm - 7:30pm`, `1 - 2pm` and `11 - 12noon`.
 *
 * @param text Dialog text.
 * @returns The range, or null when no usable time is present.
 */
export function parseTimeRange(text: string): TimeRange | null {
  TIME_RANGE_PATTERN.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = TIME_RANGE_PATTERN.exec(text)) !== null) {
    // "0-6 months" is an age range, not a session time: a real time carries
    // minutes or an am/pm marker on at least one side.
    if (!(match[2] || match[3] || match[5] || match[6])) continue;

    const range = rangeFromMatch(match);
    if (range) return range;
  }

  return null;
}

/**
 * Reports whether a dialog prints a postcode, which online sessions do not.
 *
 * @param text Dialog text.
 * @returns True when a postcode is present.
 */
export function hasPostcode(text: string): boolean {
  return POSTCODE_PATTERN.test(text.replace(/\s+/g, " "));
}

/**
 * Reads the age range out of phrases like "up to the age of 4 years",
 * "ages 3-4 years" or "6 months to 2 years".
 *
 * @param text Dialog text.
 * @returns Age range in months, or null when nothing is stated.
 */
export function parseAges(text: string): { minMonths: number; maxMonths: number } | null {
  const range = /(?:aged|ages)\s*(\d{1,2})\s*(?:-|–|to)\s*(\d{1,2})/i.exec(text);
  if (range) {
    return { minMonths: Number(range[1]) * 12, maxMonths: Number(range[2]) * 12 };
  }

  const upTo = /up to (?:the age of )?(\d{1,2})\s*(years?|months?)/i.exec(text);
  if (upTo) {
    const months =
      upTo[2].toLowerCase().startsWith("m")
        ? Number(upTo[1])
        : Number(upTo[1]) * 12;
    return { minMonths: 0, maxMonths: months };
  }

  const from = /(\d{1,2})\s*(months?|years?)\s*(?:-|–|to)\s*(\d{1,2})\s*(months?|years?)/i.exec(
    text,
  );
  if (from) {
    const factorFor = (unit: string) => (unit.toLowerCase().startsWith("m") ? 1 : 12);
    return {
      minMonths: Number(from[1]) * factorFor(from[2]),
      maxMonths: Number(from[3]) * factorFor(from[4]),
    };
  }

  return null;
}

/**
 * Extracts the description, which sits after the availability line.
 *
 * @param text Dialog text.
 * @returns The remaining prose, or an empty string.
 */
function parseDescription(text: string): string {
  const marker = /Available to [A-Za-z ]+residents?/i.exec(text);
  const tail = marker ? text.slice(marker.index + marker[0].length) : text;
  return tail
    .replace(/\s*Book a place\s*Close\s*$/i, "")
    // The dialog flattens adjacent sentences without a separator.
    .replace(/([a-z0-9).])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses the text of a Changes activity dialog.
 *
 * The dialog is flat text once rendered, so the fields are picked out with
 * anchored patterns rather than by position.
 *
 * @param text Dialog innerText.
 * @returns The session, or null when the required pieces are missing.
 */
export function parseChangesDialog(text: string): ChangesSession | null {
  const flat = text.replace(/\s+/g, " ").trim();

  const date = DATE_PATTERN.exec(flat);
  const time = parseTimeRange(flat);
  const postcode = POSTCODE_PATTERN.exec(flat);

  if (!date || !time || !postcode) return null;

  const month = MONTHS[date[3].toLowerCase()];
  if (!month) return null;

  const titleMatch = /Course Details\s+(.*?)\s+Full details/.exec(flat);
  const title = titleMatch?.[1]?.trim();
  if (!title) return null;

  const addressStart = flat.indexOf(date[0]) + date[0].length;
  const addressEnd = flat.indexOf(time.text, addressStart);
  const address = flat
    .slice(addressStart, addressEnd === -1 ? undefined : addressEnd)
    .replace(/^[\s,]+|[\s,]+$/g, "");

  const parts = address
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;

  const venueName = parts[0];
  const postcodeText = `${postcode[1]} ${postcode[2]}`;
  const addressLines = parts
    .slice(1)
    .filter((part) => !POSTCODE_PATTERN.test(part));

  return {
    title,
    date: `${date[4]}-${String(month).padStart(2, "0")}-${String(Number(date[2])).padStart(2, "0")}`,
    start: time.start,
    end: time.end,
    venueName,
    addressLines,
    postcode: postcodeText,
    description: parseDescription(flat),
    ages: parseAges(flat),
  };
}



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
const TIME_PATTERN = /(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})/;
const POSTCODE_PATTERN = /\b([A-Z]{1,2}\d{1,2}[A-Z]?)\s?(\d[A-Z]{2})\b/;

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
  const time = TIME_PATTERN.exec(flat);
  const postcode = POSTCODE_PATTERN.exec(flat);

  if (!date || !time || !postcode) return null;

  const month = MONTHS[date[3].toLowerCase()];
  if (!month) return null;

  const titleMatch = /Course Details\s+(.*?)\s+Full details/.exec(flat);
  const title = titleMatch?.[1]?.trim();
  if (!title) return null;

  const addressStart = flat.indexOf(date[0]) + date[0].length;
  const addressEnd = flat.indexOf(time[0], addressStart);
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
    start: `${time[1].padStart(2, "0")}:${time[2]}`,
    end: `${time[3].padStart(2, "0")}:${time[4]}`,
    venueName,
    addressLines,
    postcode: postcodeText,
    description: parseDescription(flat),
    ages: parseAges(flat),
  };
}



import type { AgeRange } from "../lib/schema";

/**
 * Permissive postcode detector: it also accepts the letter `O` where a zero
 * belongs, so the row is repaired rather than dropped.
 */
const POSTCODE_IN_TEXT = /\b[A-Z]{1,2}[0-9O][A-Z0-9]?\s?[0-9O][A-Z0-9]{2}\b/g;
const POSTCODE_COMPACT = /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/;

/**
 * Lookalike characters that councils paste into postcodes, mostly Cyrillic
 * from Word documents. Left unmapped, a postcode like `B18 4АН` silently loses
 * its incode.
 */
const HOMOGLYPHS: Record<string, string> = {
  "А": "A", "В": "B", "Е": "E", "К": "K", "М": "M", "Н": "H", "О": "O",
  "Р": "P", "С": "C", "Т": "T", "У": "Y", "Х": "X", "І": "I", "Ј": "J",
  "Ѕ": "S", "Ԛ": "Q", "Ԝ": "W", "а": "A", "е": "E", "о": "O", "р": "P",
  "с": "C", "у": "Y", "х": "X", "і": "I", "ј": "J", "ѕ": "S",
};

/**
 * Repairs the letter/digit confusion that UK postcodes attract.
 *
 * The second-to-last character of the outward code is always a digit, and the
 * incode is always digit-letter-letter, so those positions decide whether an
 * `O` is a zero and an `I` is a one.
 *
 * @param compact Uppercase postcode with separators removed.
 * @returns A repaired postcode, or the input unchanged when it is too short.
 */
function repairPostcode(compact: string): string {
  if (compact.length < 5 || compact.length > 7) return compact;

  const inward = compact.slice(-3).split("");
  const outward = compact.slice(0, -3).split("");

  const digitAt = outward.length - 2;
  if (digitAt >= 0) {
    outward[digitAt] = outward[digitAt]
      .replace("O", "0")
      .replace("I", "1")
      .replace("L", "1");
  }

  inward[0] = inward[0].replace("O", "0").replace("I", "1").replace("L", "1");
  inward[1] = inward[1].replace("0", "O").replace("1", "I");
  inward[2] = inward[2].replace("0", "O").replace("1", "I");

  return [...outward, ...inward].join("");
}

/**
 * Normalises a UK postcode to uppercase with a single space before the incode.
 *
 * @param value Raw postcode, possibly lowercase, unspaced or carrying
 *   lookalike characters.
 * @returns Normalised postcode, or null when it is not a UK postcode.
 */
export function normalisePostcode(value: string): string | null {
  const mapped = mapHomoglyphs(value);
  const compact = mapped.replace(/[^A-Z0-9]/g, "");
  const repaired = repairPostcode(compact);

  if (!POSTCODE_COMPACT.test(repaired)) return null;
  return `${repaired.slice(0, -3)} ${repaired.slice(-3)}`;
}

/**
 * Replaces lookalike characters without changing string length.
 *
 * Length is preserved so an index found in the mapped text can be used to slice
 * the original.
 *
 * @param text Any text.
 * @returns Text with homoglyphs replaced.
 */
function mapHomoglyphs(text: string): string {
  return [...text.toUpperCase()]
    .map((character) => HOMOGLYPHS[character] ?? character)
    .join("");
}

/**
 * Finds the last postcode mentioned in a block of text.
 *
 * The last one is used because venue cells put the postcode at the end.
 *
 * @param text Text that may contain a postcode.
 * @returns Normalised postcode, or null.
 */
export function findPostcode(text: string): string | null {
  const matches = mapHomoglyphs(text).match(POSTCODE_IN_TEXT);
  if (!matches) return null;
  return normalisePostcode(matches.at(-1) ?? "");
}

export interface VenueCell {
  name: string;
  addressLines: string[];
  postcode: string;
}

/**
 * Splits a source cell that jams a venue name, street and postcode together.
 *
 * Prefers a known venue name as the split point, then falls back to the first
 * comma. The address is best-effort; the postcode is what the map depends on.
 *
 * @param cell Raw cell text.
 * @param knownVenues Canonical venue names to prefer as the split point.
 * @returns The split venue, or null when no postcode is present.
 */
export function splitVenueCell(
  cell: string,
  knownVenues: string[] = [],
): VenueCell | null {
  const mapped = mapHomoglyphs(cell);
  const matches = [...mapped.matchAll(POSTCODE_IN_TEXT)];
  const last = matches.at(-1);

  if (!last || last.index === undefined) return null;

  const postcode = normalisePostcode(last[0]);
  if (!postcode) return null;

  const remainder = (
    cell.slice(0, last.index) +
    " " +
    cell.slice(last.index + last[0].length)
  )
    .replace(/\s+/g, " ")
    .replace(/[\s,]+$/, "")
    .replace(/^[\s,]+/, "")
    .trim();

  const lower = remainder.toLowerCase();
  const known = [...knownVenues]
    .sort((a, b) => b.length - a.length)
    .find((venue) => lower.startsWith(venue.toLowerCase()));

  let name: string;
  let address: string;

  if (known) {
    name = remainder.slice(0, known.length).trim();
    address = remainder.slice(known.length).trim();
  } else {
    const comma = remainder.indexOf(",");
    if (comma === -1) {
      name = remainder;
      address = "";
    } else {
      name = remainder.slice(0, comma).trim();
      address = remainder.slice(comma + 1).trim();
    }
  }

  const addressLines = address
    .split(",")
    .map((line) => line.trim())
    .filter(Boolean);

  return { name: name || remainder, addressLines, postcode };
}

/**
 * Reads an age range such as `0 to 4`, `0-5 years` or `6 weeks to 6 months`.
 *
 * @param text Raw age text.
 * @returns Age range in months, or null when it cannot be read.
 */
export function parseAgeRange(text: string): AgeRange | null {
  const value = text.trim().toLowerCase();
  if (!value) return null;

  const range = /(\d{1,2})\s*(?:to|-|–|and)\s*(\d{1,2})\s*(months?|mths?|years?|yrs?)?/.exec(
    value,
  );

  if (range) {
    const isMonths = /^m/.test(range[3] ?? "");
    const factor = isMonths ? 1 : 12;
    const minMonths = Number(range[1]) * factor;
    const maxMonths = Number(range[2]) * factor;
    if (minMonths > maxMonths || maxMonths > 300) return null;
    return { minMonths, maxMonths };
  }

  const single = /(?:up to|under)\s*(\d{1,2})\s*(months?|mths?|years?|yrs?)?/.exec(
    value,
  );
  if (single) {
    const isMonths = /^m/.test(single[2] ?? "");
    const maxMonths = Number(single[1]) * (isMonths ? 1 : 12);
    if (maxMonths > 300) return null;
    return { minMonths: 0, maxMonths };
  }

  return null;
}

export interface ParsedContact {
  phone?: string;
  email?: string;
}

/**
 * Pulls a phone number and email address out of a contact cell.
 *
 * Only what is printed is returned; nothing is looked up.
 *
 * @param text Raw contact cell.
 * @returns Whatever could be read, possibly empty.
 */
export function parseContact(text: string): ParsedContact {
  const contact: ParsedContact = {};

  const email = /[\w.+-]+@[\w-]+\.[\w.-]+/.exec(text)?.[0];
  if (email) contact.email = email.toLowerCase();

  const phone = /\b0\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4}\b/.exec(text)?.[0];
  if (phone) contact.phone = phone.replace(/[^\d]/g, "");
  else {
    const mobile = /\b07\d{3}[\s-]?\d{6}\b/.exec(text)?.[0];
    if (mobile) contact.phone = mobile.replace(/[^\d]/g, "");
  }

  return contact;
}

import { createHash } from "node:crypto";

/**
 * Reduces a string to lowercase words joined by hyphens.
 *
 * @param input Arbitrary text.
 * @returns A URL-safe slug.
 */
export function slug(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Builds the key that identifies a venue across sources.
 *
 * @param name Venue name.
 * @param postcode Normalised postcode.
 * @returns Stable venue key.
 */
export function venueKey(name: string, postcode: string): string {
  return `${slug(name)}@${postcode.replace(/\s+/g, "").toLowerCase()}`;
}

export interface ListingIdentity {
  venueName: string;
  postcode: string;
  title: string;
  days: string[];
  start: string;
  /** For one-off sessions, the date, so two dates do not collide. */
  date?: string;
  /** For rules that are not weekly, the recurrence, so variants do not collide. */
  recurrence?: string;
}

/**
 * Derives the stable id for a session.
 *
 * The id is what lets weekly runs diff cleanly: the same session at the same
 * venue produces the same id, whatever the source or the extraction method.
 *
 * @param input Fields that identify a session.
 * @returns A 16-character hex id.
 */
export function listingIdFor(input: ListingIdentity): string {
  const days = [...input.days].sort().join(",");
  const material = [
    venueKey(input.venueName, input.postcode),
    slug(input.title),
    days,
    input.start,
    // Only one-off sessions carry a date; appending an empty segment would
    // re-key every existing recurring record.
    ...(input.date ? [input.date] : []),
    ...(input.recurrence ? [input.recurrence] : []),
  ].join("|");

  return createHash("sha1").update(material).digest("hex").slice(0, 16);
}

/**
 * Derives the id for a place (a café, a soft-play venue) which has no schedule.
 *
 * @param name Venue name.
 * @param postcode Normalised postcode, or a place id when there is no postcode.
 * @returns A 16-character hex id.
 */
export function placeIdFor(name: string, postcode: string): string {
  return createHash("sha1")
    .update(`place|${venueKey(name, postcode)}`)
    .digest("hex")
    .slice(0, 16);
}

/**
 * Derives an id for a record that has no usable schedule yet.
 *
 * Needs-review records still need identity so a reviewer's fix survives the
 * next run.
 *
 * @param sourceRef Stable reference to the row or card.
 * @returns A 16-character hex id.
 */
export function idFromSourceRef(sourceRef: string): string {
  return createHash("sha1").update(`ref|${sourceRef}`).digest("hex").slice(0, 16);
}



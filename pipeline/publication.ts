import { BOROUGHS, REGION_BOUNDS, type Borough } from "../lib/schema";

export type Availability = "public" | "doubt";

export interface PublicationInput {
  /** True when the record has a usable schedule (always true for places). */
  hasSchedule: boolean;
  /** True when the source printed a phone number or email. */
  hasContact: boolean;
  geo: { lat: number; lng: number } | null;
  availability: Availability;
  schemaValid: boolean;
  locationPrecision: "address" | "postcode" | "venue";
  hasAgeRange: boolean;
  /** Reasons the extractor itself wants a human to look. */
  extractorReview?: string[];
  extraFlags?: string[];
}

export interface PublicationDecision {
  status: "published" | "needs_review";
  flagged: boolean;
  flagReasons: string[];
  reviewReasons: string[];
}

/**
 * Maps a postcodes.io district name to one of the seven boroughs.
 *
 * @param district Administrative district from postcodes.io.
 * @returns The borough, or null when the postcode sits outside the region.
 */
export function boroughFromDistrict(district: string): Borough | null {
  const match = BOROUGHS.find(
    (borough) => borough.toLowerCase() === district.trim().toLowerCase(),
  );
  return match ?? null;
}

/**
 * Checks that a coordinate falls inside the region.
 *
 * @param geo Coordinates to test.
 * @returns True when inside the West Midlands bounding box.
 */
export function isInsideRegion(geo: { lat: number; lng: number }): boolean {
  return (
    geo.lat >= REGION_BOUNDS.minLat &&
    geo.lat <= REGION_BOUNDS.maxLat &&
    geo.lng >= REGION_BOUNDS.minLng &&
    geo.lng <= REGION_BOUNDS.maxLng
  );
}

/**
 * Applies the publication policy: publish by default, block only what would
 * mislead, flag what is merely incomplete.
 *
 * @param input Everything the gate needs to know.
 * @returns Status plus the reasons behind it.
 */
export function decidePublication(input: PublicationInput): PublicationDecision {
  const reviewReasons: string[] = [];

  if (!input.schemaValid) reviewReasons.push("schema invalid");
  // A listing with no date or time is still useful, but only if someone can be
  // asked about it.
  if (!input.hasSchedule && !input.hasContact) {
    reviewReasons.push("no date or time, and no contact details");
  }
  if (!input.geo) reviewReasons.push("could not be placed on the map");
  else if (!isInsideRegion(input.geo)) reviewReasons.push("outside the West Midlands");
  if (input.availability === "doubt") reviewReasons.push("public availability in doubt");
  for (const reason of input.extractorReview ?? []) reviewReasons.push(reason);

  if (reviewReasons.length > 0) {
    return {
      status: "needs_review",
      flagged: false,
      flagReasons: [],
      reviewReasons,
    };
  }

  const flagReasons: string[] = [];
  if (!input.hasSchedule) flagReasons.push("no date or time in source");
  if (input.locationPrecision === "postcode") flagReasons.push("postcode-only location");
  if (!input.hasAgeRange) flagReasons.push("no age range in source");
  for (const reason of input.extraFlags ?? []) flagReasons.push(reason);

  return {
    status: "published",
    flagged: flagReasons.length > 0,
    flagReasons,
    reviewReasons: [],
  };
}

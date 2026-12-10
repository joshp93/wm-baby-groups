import type { FeatureCollection, Point } from "geojson";
import type { Listing, Occurrence } from "./types";
import { pinColourFor } from "./tags";

export interface ListingFeatureProperties {
  id: string;
  title: string;
  venue: string;
  colour: string;
  /** Sessions for this listing inside the active window. */
  sessions: number;
  /** Start of the next session in epoch milliseconds; null when undated. */
  nextStart: number | null;
}

/**
 * Collapses sessions into one map pin per listing, so a weekly group is a
 * single marker with a session count rather than fourteen stacked pins.
 *
 * Listings with no date or time still get a pin, because the venue is known and
 * the detail card explains that times are unconfirmed.
 *
 * @param occurrences Sessions inside the active window.
 * @param undated Published listings without a schedule.
 * @returns GeoJSON points keyed by listing id.
 */
export function buildFeatures(
  occurrences: Occurrence[],
  undated: Listing[] = [],
): FeatureCollection<Point, ListingFeatureProperties> {
  const byListing = new Map<
    string,
    { listing: Listing; sessions: number; nextStart: number | null }
  >();

  for (const { listing, start } of occurrences) {
    const existing = byListing.get(listing.id);
    if (existing) {
      existing.sessions += 1;
      existing.nextStart = Math.min(existing.nextStart ?? Infinity, start.getTime());
      continue;
    }
    byListing.set(listing.id, {
      listing,
      sessions: 1,
      nextStart: start.getTime(),
    });
  }

  for (const listing of undated) {
    if (byListing.has(listing.id)) continue;
    byListing.set(listing.id, { listing, sessions: 0, nextStart: null });
  }

  return {
    type: "FeatureCollection",
    features: [...byListing.values()].map(({ listing, sessions, nextStart }) => ({
      type: "Feature",
      id: listing.id,
      geometry: {
        type: "Point",
        coordinates: [listing.venue.lng, listing.venue.lat],
      },
      properties: {
        id: listing.id,
        title: listing.title,
        venue: listing.venue.name,
        colour: pinColourFor(listing.tags),
        sessions,
        nextStart,
      },
    })),
  };
}

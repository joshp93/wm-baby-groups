import type { FeatureCollection, Point } from "geojson";
import type { Occurrence } from "./types";
import { pinColourFor } from "./tags";

export interface ListingFeatureProperties {
  id: string;
  title: string;
  venue: string;
  colour: string;
  /** Sessions for this listing inside the active window. */
  sessions: number;
  /** Start of the next session, as epoch milliseconds. */
  nextStart: number;
}

/**
 * Collapses sessions into one map pin per listing, so a weekly group is a
 * single marker with a session count rather than fourteen stacked pins.
 *
 * @param occurrences Sessions inside the active window.
 * @returns GeoJSON points keyed by listing id.
 */
export function buildFeatures(
  occurrences: Occurrence[],
): FeatureCollection<Point, ListingFeatureProperties> {
  const byListing = new Map<
    string,
    { listing: Occurrence["listing"]; sessions: number; nextStart: number }
  >();

  for (const { listing, start } of occurrences) {
    const existing = byListing.get(listing.id);
    if (existing) {
      existing.sessions += 1;
      existing.nextStart = Math.min(existing.nextStart, start.getTime());
      continue;
    }
    byListing.set(listing.id, {
      listing,
      sessions: 1,
      nextStart: start.getTime(),
    });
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

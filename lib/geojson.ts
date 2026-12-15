import type { FeatureCollection, Point, Polygon } from "geojson";
import type { Listing, LocationFilter, Occurrence } from "./types";
import { pinColourFor } from "./tags";

const EARTH_RADIUS_MILES = 3958.8;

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

/**
 * Builds a polygon approximating the selected search radius.
 *
 * @param location Centre of the search.
 * @param radiusMiles Radius in miles.
 * @returns A single-polygon feature collection for MapLibre.
 */
export function buildRadiusFeature(
  location: LocationFilter,
  radiusMiles: number,
): FeatureCollection<Polygon, { label: string }> {
  const steps = 64;
  const angular = Math.max(0, radiusMiles) / EARTH_RADIUS_MILES;
  const lat1 = (location.lat * Math.PI) / 180;
  const lng1 = (location.lng * Math.PI) / 180;
  const ring: Array<[number, number]> = [];

  for (let index = 0; index <= steps; index += 1) {
    const bearing = (2 * Math.PI * index) / steps;
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(angular) +
        Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing),
    );
    const lng2 =
      lng1 +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
        Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
      );
    const lng = ((lng2 * 180) / Math.PI + 540) % 360 - 180;
    ring.push([lng, (lat2 * 180) / Math.PI]);
  }

  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { label: location.label },
        geometry: { type: "Polygon", coordinates: [ring] },
      },
    ],
  };
}

import type { Listing } from "./schema";

export type {
  AgeRange,
  Borough,
  Listing,
  ListingContact,
  ListingKind,
  ListingStatus,
  LocationPrecision,
  Price,
  Schedule,
  Venue,
} from "./schema";

export interface Occurrence {
  listing: Listing;
  start: Date;
  /** Null when the source prints only a start time. */
  end: Date | null;
}

export interface LocationFilter {
  label: string;
  lat: number;
  lng: number;
}

export interface Filters {
  query: string;
  day: number | null;
  ageBand: string | null;
  freeOnly: boolean;
  tags: string[];
  location: LocationFilter | null;
  radiusMiles: number;
}

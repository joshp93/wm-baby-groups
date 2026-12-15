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
  end: Date;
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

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

export interface Filters {
  query: string;
  day: number | null;
  ageBand: string | null;
  freeOnly: boolean;
  tags: string[];
}

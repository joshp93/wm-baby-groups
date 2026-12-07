export type Borough =
  | "Birmingham"
  | "Coventry"
  | "Dudley"
  | "Sandwell"
  | "Solihull"
  | "Walsall"
  | "Wolverhampton";

export type ListingStatus = "published" | "needs_review" | "expired";

export interface Venue {
  name: string;
  addressLines: string[];
  postcode: string;
  borough: Borough;
  lat: number;
  lng: number;
}

export interface Schedule {
  kind: "recurring" | "oneoff";
  /**
   * RFC 5545 recurrence rule without the DTSTART line, e.g. `FREQ=WEEKLY;BYDAY=WE`.
   * Absent for one-off sessions.
   */
  rrule?: string;
  /** Wall-clock start time in Europe/London, e.g. `2026-01-07T10:00`. */
  dtstart: string;
  durationMins: number;
  timezone: "Europe/London";
  termTimeOnly?: boolean;
}

export interface ListingContact {
  phone?: string;
  email?: string;
  website?: string;
}

export interface AgeRange {
  minMonths: number;
  maxMonths: number;
}

export interface Listing {
  id: string;
  title: string;
  /** Taken from the source listing, not generated. */
  description: string;
  schedule: Schedule;
  venue: Venue;
  price: { label: string; isFree: boolean };
  bookingUrl?: string;
  sourceUrl: string;
  sourceName: string;
  contact?: ListingContact;
  tags: string[];
  ages: AgeRange;
  status: ListingStatus;
  /** ISO date (yyyy-mm-dd) the record was last confirmed against its source. */
  lastVerifiedAt: string;
}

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

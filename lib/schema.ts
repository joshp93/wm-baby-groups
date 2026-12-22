import { z } from "zod";

/** The seven West Midlands metropolitan boroughs. */
export const BOROUGHS = [
  "Birmingham",
  "Coventry",
  "Dudley",
  "Sandwell",
  "Solihull",
  "Walsall",
  "Wolverhampton",
] as const;

export const BoroughSchema = z.enum(BOROUGHS);

export const LISTING_STATUSES = [
  "draft",
  "published",
  "needs_review",
  "expired",
  "rejected",
] as const;

export const ListingStatusSchema = z.enum(LISTING_STATUSES);

export const ListingKindSchema = z.enum(["session", "place"]);

/** UK postcode, optionally with the space omitted by the source. */
export const POSTCODE_PATTERN =
  /^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/;

export const POSTCODE_REGEX = new RegExp(POSTCODE_PATTERN);

/** Generous bounding box covering the seven boroughs plus a margin. */
export const REGION_BOUNDS = {
  minLat: 52.2,
  maxLat: 52.8,
  minLng: -2.5,
  maxLng: -1.3,
} as const;

export const VenueSchema = z.object({
  name: z.string().min(1),
  addressLines: z.array(z.string().min(1)).min(1),
  postcode: z.string().regex(POSTCODE_REGEX, "not a UK postcode"),
  borough: BoroughSchema,
  lat: z
    .number()
    .gte(REGION_BOUNDS.minLat)
    .lte(REGION_BOUNDS.maxLat),
  lng: z
    .number()
    .gte(REGION_BOUNDS.minLng)
    .lte(REGION_BOUNDS.maxLng),
});

/** Wall-clock time, `HH:MM`. */
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export const WEEKDAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;

export const WeekdaySchema = z.enum(WEEKDAY_CODES);

export const ScheduleSlotSchema = z.object({
  start: z.string().regex(TIME_PATTERN, "expected HH:MM"),
  /** Omitted when the source prints only a start time. */
  end: z.string().regex(TIME_PATTERN, "expected HH:MM").optional(),
});

export const ScheduleSchema = z
  .object({
    kind: z.enum(["recurring", "oneoff"]),
    /** RFC 5545 rule without the DTSTART line, e.g. `FREQ=WEEKLY;BYDAY=WE`. */
    rrule: z.string().optional(),
    /** Wall-clock start in Europe/London, e.g. `2026-01-07T10:00`. */
    dtstart: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
    /** Omitted when the source gives no end time or duration. */
    durationMins: z.number().int().positive().max(600).optional(),
    timezone: z.literal("Europe/London"),
    termTimeOnly: z.boolean().optional(),
    /**
     * More than one session per day, e.g. 10:00–12:00 and 13:00–14:30, when
     * every day runs the same times. Supersedes `dtstart`/`durationMins` for
     * expansion; those two still describe the first slot.
     */
    slots: z.array(ScheduleSlotSchema).min(1).optional(),
    /**
     * Different times on different days, e.g. Wednesday 13:00–14:00 but
     * Thursday 12:30–14:30. When present this is authoritative.
     */
    slotsByDay: z.record(WeekdaySchema, z.array(ScheduleSlotSchema).min(1)).optional(),
  })
  .refine((schedule) => schedule.kind === "oneoff" || Boolean(schedule.rrule), {
    message: "a recurring schedule needs an rrule",
    path: ["rrule"],
  })
  .refine(
    (schedule) =>
      (!schedule.slots ||
        schedule.slots.every(
          (slot) => slot.end === undefined || slot.start !== slot.end,
        )) &&
      (!schedule.slotsByDay ||
        Object.values(schedule.slotsByDay).every((slots) =>
          slots.every(
            (slot) => slot.end === undefined || slot.start !== slot.end,
          ),
        )),
    { message: "a printed end time must differ from the start", path: ["slots"] },
  )
  .refine(
    (schedule) =>
      !schedule.slotsByDay || Object.keys(schedule.slotsByDay).length > 0,
    { message: "slotsByDay needs at least one day", path: ["slotsByDay"] },
  );

export const PriceSchema = z.object({
  label: z.string().min(1),
  isFree: z.boolean(),
});

export const ContactSchema = z
  .object({
    phone: z.string().min(6).optional(),
    email: z.string().email().optional(),
    website: z.string().url().optional(),
  })
  .refine(
    (contact) =>
      Boolean(contact.phone) || Boolean(contact.email) || Boolean(contact.website),
    { message: "a contact needs at least one channel" },
  );

export const AgeRangeSchema = z
  .object({
    minMonths: z.number().int().min(0).max(300),
    maxMonths: z.number().int().min(0).max(300),
  })
  .refine((range) => range.minMonths <= range.maxMonths, {
    message: "minMonths must not exceed maxMonths",
    path: ["maxMonths"],
  });

export const LocationPrecisionSchema = z.enum(["address", "postcode", "venue"]);

/**
 * The published record. This is the contract between the pipeline, Firestore
 * and the website — everything else derives from it.
 */
export const ListingSchema = z
  .object({
    id: z.string().min(1),
    kind: ListingKindSchema.default("session"),
    title: z.string().min(1),
    /** Verbatim from the source; never generated. */
    description: z.string(),
    schedule: ScheduleSchema.nullable(),
    venue: VenueSchema,
    price: PriceSchema,
    /** A booking URL, or free text such as "Pay on arrival". */
    bookingUrl: z.string().trim().min(1).max(300).optional(),
    sourceUrl: z.string().url(),
    sourceName: z.string().min(1),
    contact: ContactSchema.optional(),
    tags: z.array(z.string()).default([]),
    ages: AgeRangeSchema.nullable(),
    status: ListingStatusSchema,
    locationPrecision: LocationPrecisionSchema.optional(),
    flagged: z.boolean().optional(),
    flagReasons: z.array(z.string()).optional(),
    /** Why the record is waiting for review; cleared once a decision is made. */
    reviewReasons: z.array(z.string()).optional(),
    /** ISO date, `yyyy-mm-dd`. */
    lastVerifiedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .refine(
    (listing) => listing.kind !== "place" || listing.schedule === null,
    { message: "a place must not have a schedule", path: ["schedule"] },
  );

export const SnapshotSchema = z.object({
  generatedAt: z.string(),
  listings: z.array(ListingSchema),
});

export type Borough = z.infer<typeof BoroughSchema>;
export type ListingStatus = z.infer<typeof ListingStatusSchema>;
export type ListingKind = z.infer<typeof ListingKindSchema>;
export type Venue = z.infer<typeof VenueSchema>;
export type Schedule = z.infer<typeof ScheduleSchema>;
export type ScheduleSlot = z.infer<typeof ScheduleSlotSchema>;
export type Weekday = z.infer<typeof WeekdaySchema>;
export type Price = z.infer<typeof PriceSchema>;
export type ListingContact = z.infer<typeof ContactSchema>;
export type AgeRange = z.infer<typeof AgeRangeSchema>;
export type LocationPrecision = z.infer<typeof LocationPrecisionSchema>;
export type Listing = z.infer<typeof ListingSchema>;
export type Snapshot = z.infer<typeof SnapshotSchema>;

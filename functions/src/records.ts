import type { Listing } from "./schema";

/** Fields a reviewer may edit. Status and identity are not among them. */
export const EDITABLE_FIELDS = [
  "title",
  "description",
  "venue",
  "schedule",
  "ages",
  "tags",
  "price",
  "bookingUrl",
  "contact",
] as const;

export type EditableField = (typeof EDITABLE_FIELDS)[number];

/**
 * Lists the editable fields whose values differ between two listings.
 *
 * @param before Stored listing.
 * @param after Edited listing.
 * @returns Field names that changed.
 */
export function diffEditable(before: Listing, after: Listing): EditableField[] {
  return EDITABLE_FIELDS.filter((field) => {
    const a = JSON.stringify(before[field] ?? null);
    const b = JSON.stringify(after[field] ?? null);
    return a !== b;
  });
}

/**
 * Builds the overrides object for a set of edited fields.
 *
 * @param existing Overrides already on the record.
 * @param after Edited listing.
 * @param fields Fields that changed.
 * @returns Overrides with the edited values applied.
 */
export function mergeOverrides(
  existing: Partial<Listing> | undefined,
  after: Listing,
  fields: EditableField[],
): Partial<Listing> {
  const overrides: Partial<Listing> = { ...(existing ?? {}) };
  for (const field of fields) {
    (overrides as Record<string, unknown>)[field] = after[field];
  }
  return overrides;
}

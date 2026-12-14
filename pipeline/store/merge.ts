import type { Listing } from "../../lib/schema";
import type { StoredListing } from "./types";

/** Fields compared between runs. `lastVerifiedAt` is bookkeeping, not content. */
const CONTENT_FIELDS = [
  "title",
  "description",
  "schedule",
  "venue",
  "price",
  "bookingUrl",
  "contact",
  "tags",
  "ages",
  "locationPrecision",
  "kind",
] as const;

/**
 * Applies human edits on top of an extracted record.
 *
 * @param listing Freshly extracted listing.
 * @param overrides Fields a reviewer has changed.
 * @returns The listing with overrides applied.
 */
export function applyOverrides(
  listing: Listing,
  overrides: Partial<Listing> | undefined,
): Listing {
  if (!overrides) return listing;
  return { ...listing, ...overrides };
}

/**
 * Lists the content fields whose values differ between two listings.
 *
 * @param before Stored listing.
 * @param after Incoming listing.
 * @returns Field names that changed.
 */
export function diffFields(before: Listing, after: Listing): string[] {
  return CONTENT_FIELDS.filter((field) => {
    const a = JSON.stringify(before[field] ?? null);
    const b = JSON.stringify(after[field] ?? null);
    return a !== b;
  });
}

export interface MergeInput {
  existing: StoredListing | null;
  incoming: Listing;
  sourceId: string;
  runId: string;
  now: string;
}

export interface MergeResult {
  stored: StoredListing;
  change: "added" | "changed" | "unchanged";
  fields: string[];
}

/**
 * Folds an extracted listing into the store, preserving review decisions.
 *
 * A rejected record stays rejected. An approved record stays published. In both
 * cases a human decision outranks whatever the extractor produced this run.
 *
 * @param input Existing record, incoming listing and run metadata.
 * @returns The record to persist, plus what changed.
 */
export function mergeListing(input: MergeInput): MergeResult {
  const { existing, incoming, sourceId, runId, now } = input;

  const resolved: Listing = {
    ...applyOverrides(incoming, existing?.overrides),
    lastVerifiedAt: now.slice(0, 10),
  };

  if (existing?.review?.status === "rejected") {
    resolved.status = "rejected";
    resolved.flagged = false;
  } else if (existing?.review?.status === "approved") {
    resolved.status = "published";
    resolved.flagged = false;
  }

  if (resolved.status === "published" || resolved.status === "rejected") {
    resolved.reviewReasons = [];
  }

  if (!existing) {
    return {
      stored: {
        id: incoming.id,
        sourceId,
        listing: resolved,
        firstSeenAt: now,
        lastSeenAt: now,
        lastRunId: runId,
        missCount: 0,
        updatedAt: now,
      },
      change: "added",
      fields: [],
    };
  }

  const fields = diffFields(existing.listing, resolved);
  const wasExpired = existing.listing.status === "expired";

  return {
    stored: {
      ...existing,
      listing: resolved,
      lastSeenAt: now,
      lastRunId: runId,
      missCount: 0,
      updatedAt: now,
    },
    change: fields.length > 0 || wasExpired ? "changed" : "unchanged",
    fields,
  };
}

export interface MissResult {
  stored: StoredListing;
  justExpired: boolean;
}

/**
 * Records that a stored listing was not found in this run.
 *
 * A single miss is tolerated so a transient fetch failure cannot wipe the map;
 * the record expires only after two consecutive misses.
 *
 * @param existing Stored record.
 * @param runId Run that missed it.
 * @param now Timestamp.
 * @returns The updated record and whether it just expired.
 */
export function markMissing(
  existing: StoredListing,
  runId: string,
  now: string,
): MissResult {
  const missCount = existing.missCount + 1;
  const shouldExpire =
    missCount >= 2 &&
    existing.listing.status !== "rejected" &&
    existing.listing.status !== "expired";

  return {
    stored: {
      ...existing,
      missCount,
      lastRunId: runId,
      updatedAt: now,
      listing: shouldExpire
        ? { ...existing.listing, status: "expired", flagged: false }
        : existing.listing,
    },
    justExpired: shouldExpire,
  };
}

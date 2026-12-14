import type { Listing } from "../lib/schema";
import type { StoredListing } from "./store/types";

export interface VerificationChecks {
  /** null when the check was not possible (no URL, or skipped). */
  sourceReachable: boolean | null;
  postcodeResolves: boolean | null;
  coordinatesMatch: boolean | null;
}

export interface VerificationOutcome {
  stored: StoredListing;
  status: "verified" | "flagged" | "review" | "skipped";
  reasons: string[];
}

/** Consecutive failures before a record is withheld for review. */
export const REVIEW_THRESHOLD = 3;

const VERIFICATION_PREFIX = "verification:";

/**
 * Turns failed checks into human-readable reasons.
 *
 * @param checks Results of the verification run.
 * @returns Reasons, empty when everything passed.
 */
export function failureReasons(checks: VerificationChecks): string[] {
  const reasons: string[] = [];
  if (checks.sourceReachable === false) reasons.push("source unreachable");
  if (checks.postcodeResolves === false) reasons.push("postcode no longer resolves");
  if (checks.coordinatesMatch === false) {
    reasons.push("coordinates far from the postcode");
  }
  return reasons;
}

/**
 * Great-circle distance between two coordinates.
 *
 * @param a First point.
 * @param b Second point.
 * @returns Distance in metres.
 */
export function distanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const earthRadius = 6_371_000;
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;

  return 2 * earthRadius * Math.asin(Math.sqrt(h));
}

/**
 * Strips our own flags from a listing, leaving flags from ingestion intact.
 *
 * @param reasons Existing flag reasons.
 * @returns Flag reasons without verification entries.
 */
function withoutVerificationFlags(reasons: string[] | undefined): string[] {
  return (reasons ?? []).filter(
    (reason) => !reason.startsWith(VERIFICATION_PREFIX),
  );
}

/**
 * Applies verification results to a stored record.
 *
 * A single failed run is treated as noise; the record is flagged first and only
 * withheld after REVIEW_THRESHOLD consecutive failures. A later success clears
 * everything, including the failure count.
 *
 * @param record Stored record.
 * @param checks Results of the checks.
 * @param now Timestamp for the run.
 * @returns The record to persist and what happened to it.
 */
export function applyVerification(
  record: StoredListing,
  checks: VerificationChecks,
  now: string,
): VerificationOutcome {
  if (
    record.listing.status === "rejected" ||
    record.listing.status === "expired"
  ) {
    return { stored: record, status: "skipped", reasons: [] };
  }

  const reasons = failureReasons(checks);

  if (reasons.length === 0) {
    const flagReasons = withoutVerificationFlags(record.listing.flagReasons);
    const wasHeldByVerification =
      (record.verifyFailures ?? 0) >= REVIEW_THRESHOLD &&
      record.listing.status === "needs_review";

    return {
      stored: {
        ...record,
        verifyFailures: 0,
        updatedAt: now,
        listing: {
          ...record.listing,
          status: wasHeldByVerification ? "published" : record.listing.status,
          ...(wasHeldByVerification ? { reviewReasons: [] } : {}),
          lastVerifiedAt: now.slice(0, 10),
          flagged: flagReasons.length > 0,
          flagReasons,
        },
      },
      status: "verified",
      reasons: [],
    };
  }

  const failures = (record.verifyFailures ?? 0) + 1;
  const toReview = failures >= REVIEW_THRESHOLD;
  const flagReasons = [
    ...withoutVerificationFlags(record.listing.flagReasons),
    ...reasons.map((reason) => `${VERIFICATION_PREFIX} ${reason}`),
  ];

  const listing: Listing = {
    ...record.listing,
    flagged: true,
    flagReasons,
    ...(toReview
      ? {
          status: "needs_review" as const,
          reviewReasons: reasons.map((reason) => `verification failed: ${reason}`),
        }
      : {}),
  };

  return {
    stored: {
      ...record,
      verifyFailures: failures,
      updatedAt: now,
      listing,
    },
    status: toReview ? "review" : "flagged",
    reasons,
  };
}

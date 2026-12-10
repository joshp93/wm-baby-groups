import type { Listing } from "../../lib/schema";

export type ReviewStatus = "pending" | "approved" | "rejected";

export interface ReviewState {
  status: ReviewStatus;
  by?: string;
  at?: string;
  note?: string;
}

/**
 * A listing as the store holds it: the published record plus the bookkeeping
 * that makes repeated runs safe.
 */
export interface StoredListing {
  id: string;
  sourceId: string;
  listing: Listing;
  firstSeenAt: string;
  lastSeenAt: string;
  lastRunId: string;
  /** Consecutive runs that failed to find this record. */
  missCount: number;
  /** Consecutive failed verification runs. */
  verifyFailures?: number;
  /** Fields a human has edited. These always win over the extractor. */
  overrides?: Partial<Listing>;
  review?: ReviewState;
  updatedAt: string;
}

export interface RunDiff {
  runId: string;
  sourceId: string;
  sourceName: string;
  generatedAt: string;
  documentHash: string;
  added: string[];
  changed: Array<{ id: string; fields: string[] }>;
  missing: string[];
  expired: string[];
  unchanged: number;
  counts: {
    seen: number;
    published: number;
    needsReview: number;
    flagged: number;
    rejected: number;
  };
}

export interface VerificationSummary {
  runId: string;
  generatedAt: string;
  checked: number;
  verified: number;
  flagged: number;
  review: number;
  skipped: number;
}

export interface Store {
  get(id: string): Promise<StoredListing | null>;
  listBySource(sourceId: string): Promise<StoredListing[]>;
  listAll(): Promise<StoredListing[]>;
  put(record: StoredListing): Promise<void>;
  saveRun(diff: RunDiff): Promise<void>;
  listRuns(limit: number): Promise<RunDiff[]>;
  saveVerification(summary: VerificationSummary): Promise<void>;
  listVerifications(limit: number): Promise<VerificationSummary[]>;
}




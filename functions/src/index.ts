import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { setGlobalOptions } from "firebase-functions/v2";
import { HttpsError, onCall, type CallableRequest } from "firebase-functions/v2/https";
import { z } from "zod";
import { isAdminEmail } from "./admins";
import { diffEditable, mergeOverrides } from "./records";
import { ListingSchema, type Listing } from "./schema";

initializeApp();
setGlobalOptions({ region: "europe-west2", maxInstances: 5 });

const db = getFirestore();

interface StoredListing {
  id: string;
  sourceId: string;
  listing: Listing;
  firstSeenAt: string;
  lastSeenAt: string;
  lastRunId: string;
  missCount: number;
  overrides?: Partial<Listing>;
  review?: { status: string; by?: string; at?: string; note?: string };
  updatedAt: string;
}

const STATUSES = ["needs_review", "published", "rejected", "expired"] as const;

/**
 * Rejects the call unless the caller is an allowlisted admin.
 *
 * @param request Callable request.
 * @returns The caller's email.
 */
async function requireAdmin(request: CallableRequest): Promise<string> {
  const email = request.auth?.token.email;
  if (!email) throw new HttpsError("unauthenticated", "sign in required");
  if (!(await isAdminEmail(email))) {
    throw new HttpsError("permission-denied", "not an admin");
  }
  return email;
}

/**
 * Writes an audit entry for a mutation.
 *
 * @param actor Email of the person making the change.
 * @param action Verb describing the change.
 * @param listingId Record affected.
 * @param before Previous value, if any.
 * @param after New value, if any.
 * @param note Optional reviewer note.
 */
async function audit(
  actor: string,
  action: string,
  listingId: string,
  before: unknown,
  after: unknown,
  note?: string,
): Promise<void> {
  await db.collection("auditLog").add({
    actor,
    action,
    listingId,
    before: before ?? null,
    after: after ?? null,
    note: note ?? null,
    at: new Date().toISOString(),
  });
}

/**
 * Tells the admin UI whether the signed-in user has access.
 */
export const whoami = onCall(async (request) => {
  const email = request.auth?.token.email;
  const admin = await isAdminEmail(email);
  return { email: email ?? null, admin };
});

/**
 * Lists records in a given review state.
 */
export const queue = onCall(async (request) => {
  await requireAdmin(request);

  const input = z
    .object({
      status: z.enum(STATUSES).default("needs_review"),
      limit: z.number().int().min(1).max(500).default(200),
    })
    .parse(request.data ?? {});

  const snapshot = await db
    .collection("listings")
    .where("listing.status", "==", input.status)
    .limit(input.limit)
    .get();

  const records = snapshot.docs
    .map((document) => document.data() as StoredListing)
    .sort((a, b) => a.listing.title.localeCompare(b.listing.title));

  return { records, status: input.status };
});

/**
 * Applies reviewer edits to a record, keeping them as overrides so a later
 * ingest cannot overwrite them.
 */
export const save = onCall(async (request) => {
  const actor = await requireAdmin(request);

  const input = z
    .object({
      id: z.string().min(1),
      listing: z.unknown(),
      note: z.string().max(500).optional(),
    })
    .parse(request.data ?? {});

  const reference = db.doc(`listings/${input.id}`);
  const snapshot = await reference.get();
  if (!snapshot.exists) throw new HttpsError("not-found", "listing not found");

  const record = snapshot.data() as StoredListing;
  const parsed = ListingSchema.safeParse(input.listing);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new HttpsError("invalid-argument", detail);
  }

  const fields = diffEditable(record.listing, parsed.data);
  if (fields.length === 0) return { record, changedFields: [] };

  const next: StoredListing = {
    ...record,
    listing: {
      ...parsed.data,
      id: record.id,
      status: record.listing.status,
      flagged: record.listing.flagged,
    },
    overrides: mergeOverrides(record.overrides, parsed.data, fields),
    updatedAt: new Date().toISOString(),
  };

  await reference.set(next);
  await audit(actor, "save", record.id, record.listing, next.listing, input.note);

  return { record: next, changedFields: fields };
});

/**
 * Approves, rejects or reopens a record.
 */
export const review = onCall(async (request) => {
  const actor = await requireAdmin(request);

  const input = z
    .object({
      id: z.string().min(1),
      decision: z.enum(["approve", "reject", "reopen"]),
      note: z.string().max(500).optional(),
    })
    .parse(request.data ?? {});

  const reference = db.doc(`listings/${input.id}`);
  const snapshot = await reference.get();
  if (!snapshot.exists) throw new HttpsError("not-found", "listing not found");

  const record = snapshot.data() as StoredListing;

  if (input.decision === "approve" && !record.listing.schedule) {
    throw new HttpsError(
      "failed-precondition",
      "a session needs a day and time before it can be published",
    );
  }

  const status =
    input.decision === "approve"
      ? "published"
      : input.decision === "reject"
        ? "rejected"
        : "needs_review";

  const next: StoredListing = {
    ...record,
    listing: {
      ...record.listing,
      status,
      flagged: input.decision === "reopen" ? record.listing.flagged : false,
    },
    review: {
      status:
        input.decision === "approve"
          ? "approved"
          : input.decision === "reject"
            ? "rejected"
            : "pending",
      by: actor,
      at: new Date().toISOString(),
      ...(input.note ? { note: input.note } : {}),
    },
    updatedAt: new Date().toISOString(),
  };

  await reference.set(next);
  await audit(actor, input.decision, record.id, record.listing.status, status, input.note);

  return { record: next };
});

/**
 * Hard-deletes a record, retaining an audit entry.
 */
export const remove = onCall(async (request) => {
  const actor = await requireAdmin(request);

  const input = z
    .object({
      id: z.string().min(1),
      note: z.string().max(500).optional(),
    })
    .parse(request.data ?? {});

  const reference = db.doc(`listings/${input.id}`);
  const snapshot = await reference.get();
  if (!snapshot.exists) throw new HttpsError("not-found", "listing not found");

  const record = snapshot.data() as StoredListing;
  await reference.delete();
  await audit(actor, "delete", record.id, record.listing, null, input.note);

  return { deleted: record.id };
});

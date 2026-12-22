import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { createHash } from "node:crypto";
import { setGlobalOptions } from "firebase-functions/v2";
import { HttpsError, onCall, type CallableRequest } from "firebase-functions/v2/https";
import { z } from "zod";
import { isAdminEmail } from "./admins";
import { suggestAddresses } from "./geocode";
import { listingIdFor } from "./identity";
import { decidePublication, boroughFromDistrict } from "./publication";
import { diffEditable, mergeOverrides } from "./records";
import { buildMonthlySchedule, buildOneOffSchedule, buildSchedule } from "./schedule-build";
import { sourceIdFromName } from "./sources";
import {
  BOROUGHS,
  ListingSchema,
  POSTCODE_REGEX,
  TIME_PATTERN,
  WEEKDAY_CODES,
  type Listing,
} from "./schema";
import { TAGS } from "./tags";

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
 * Proxies address autocomplete so browser CORS restrictions do not break it.
 */
export const geocodeAddress = onCall(
  { timeoutSeconds: 15 },
  async (request) => {
    const { query } = z
      .object({ query: z.string().trim().min(2).max(120) })
      .parse(request.data ?? {});
    return { suggestions: await suggestAddresses(query) };
  },
);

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
      status: z
        .union([z.enum(STATUSES), z.literal("all")])
        .default("needs_review"),
      limit: z.number().int().min(1).max(500).default(200),
    })
    .parse(request.data ?? {});

  const collection = db.collection("listings");
  const snapshot =
    input.status === "all"
      ? await collection.limit(input.limit).get()
      : await collection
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
      sourceId: z.string().min(1).optional(),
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

  let nextListing = parsed.data;
  const sourceChanged = Boolean(
    input.sourceId && input.sourceId !== record.sourceId,
  );

  if (sourceChanged && input.sourceId) {
    if (input.sourceId === "manual") {
      nextListing = { ...nextListing, sourceName: "Manual entry" };
    } else {
      const sourceSnapshot = await db.doc(`sources/${input.sourceId}`).get();
      if (!sourceSnapshot.exists) {
        throw new HttpsError(
          "invalid-argument",
          `unknown source: ${input.sourceId}`,
        );
      }
      const source = sourceSnapshot.data() as { name?: string; url?: string };
      const sourceName = source.name?.trim();
      const sourceUrl = source.url?.trim();
      nextListing = {
        ...nextListing,
        ...(sourceName ? { sourceName } : {}),
        ...(sourceUrl ? { sourceUrl } : {}),
      };
    }
  }

  const fields = diffEditable(record.listing, nextListing);
  const changedFields = [
    ...fields,
    ...(sourceChanged ? ["sourceId"] : []),
  ];
  if (changedFields.length === 0) return { record, changedFields: [] };

  const next: StoredListing = {
    ...record,
    ...(sourceChanged && input.sourceId
      ? { sourceId: input.sourceId, missCount: 0 }
      : {}),
    listing: {
      ...nextListing,
      id: record.id,
      status: record.listing.status,
      flagged: record.listing.flagged,
    },
    overrides: mergeOverrides(record.overrides, nextListing, fields),
    updatedAt: new Date().toISOString(),
  };

  await reference.set(next);
  await audit(actor, "save", record.id, record.listing, next.listing, input.note);
  if (sourceChanged) {
    await audit(
      actor,
      "source.change",
      record.id,
      record.sourceId,
      next.sourceId,
      input.note,
    );
  }

  return { record: next, changedFields };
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
      ...(status === "needs_review" ? {} : { reviewReasons: [] }),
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

const SourceInputSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9-]{2,48}$/, "use lowercase letters, digits and dashes")
    .optional(),
  name: z.string().min(2).max(120),
  url: z
    .string()
    .url()
    .refine((value) => /^https?:\/\//.test(value), "must be http or https"),
  description: z.string().max(1000).default(""),
  enabled: z.boolean().default(true),
  borough: z.enum(BOROUGHS).optional(),
});

/**
 * Lists every data source, disabled ones included.
 */
export const listSources = onCall(async (request) => {
  await requireAdmin(request);

  const snapshot = await db.collection("sources").orderBy("name").get();
  return {
    sources: snapshot.docs.map((document) => ({
      id: document.id,
      ...document.data(),
    })),
  };
});

/**
 * Creates or updates a data source.
 *
 * New sources are read by the browser agent, which is why only the URL and the
 * description are required. Existing sources keep their internal extractor.
 */
export const saveSource = onCall(async (request) => {
  const actor = await requireAdmin(request);
  const input = SourceInputSchema.parse(request.data ?? {});

  const reference = input.id
    ? db.doc(`sources/${input.id}`)
    : db.collection("sources").doc(sourceIdFromName(input.name));

  if (!reference.id) {
    throw new HttpsError("invalid-argument", "name must contain a letter or digit");
  }

  const snapshot = await reference.get();
  const before = snapshot.exists ? snapshot.data() : null;
  const now = new Date().toISOString();

  const next = {
    ...(before ?? {}),
    name: input.name,
    url: input.url,
    description: input.description,
    enabled: input.enabled,
    ...(input.borough ? { borough: input.borough } : {}),
    ...(before
      ? {}
      : {
          type: "directory",
          extractor: "browser-agent",
          createdAt: now,
        }),
    updatedAt: now,
    updatedBy: actor,
  };

  await reference.set(next);
  await audit(
    actor,
    before ? "source.save" : "source.create",
    reference.id,
    before,
    next,
  );

  return { id: reference.id, source: next };
});

/**
 * Removes a source. The records it produced stay until they expire.
 */
export const removeSource = onCall(async (request) => {
  const actor = await requireAdmin(request);
  const { id } = z.object({ id: z.string().min(1) }).parse(request.data ?? {});

  const reference = db.doc(`sources/${id}`);
  const snapshot = await reference.get();
  if (!snapshot.exists) throw new HttpsError("not-found", "source not found");

  await reference.delete();
  await audit(actor, "source.delete", id, snapshot.data(), null);

  return { deleted: id };
});

/**
 * Returns the most recent runs for the admin dashboard.
 */
export const recentRuns = onCall(async (request) => {
  await requireAdmin(request);

  const snapshot = await db
    .collection("runs")
    .orderBy("generatedAt", "desc")
    .limit(20)
    .get();

  return { runs: snapshot.docs.map((document) => document.data()) };
});

const RUN_SORTS = [
  "date_desc",
  "date_asc",
  "source_asc",
  "source_desc",
  "cost_desc",
  "cost_asc",
  "duration_desc",
  "duration_asc",
  "published_desc",
  "published_asc",
] as const;

type RunSort = (typeof RUN_SORTS)[number];

interface RunRecord {
  runId: string;
  sourceId: string;
  sourceName?: string;
  generatedAt: string;
  execution?: string;
  costUsd?: number;
  durationMs?: number;
  counts?: { published?: number };
  usage?: { promptTokens?: number; completionTokens?: number };
  [key: string]: unknown;
}

const RunsPageSchema = z.object({
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(30),
  query: z.string().max(200).default(""),
  sort: z.enum(RUN_SORTS).default("date_desc"),
});

const INVOCATION_GAP_MS = 30 * 60 * 1000;

/**
 * Estimates how many pipeline invocations the recorded source runs came from.
 *
 * Runs tagged with a Cloud Run execution name are grouped by that name. Older
 * runs have no execution field, so consecutive runs less than 30 minutes apart
 * are treated as one invocation.
 *
 * @param runs Recorded source runs.
 * @returns Total invocations and how many carried cost data.
 */
function invocationSummary(runs: RunRecord[]): {
  invocations: number;
  costedInvocations: number;
} {
  const executions = new Map<string, boolean>();
  const unlabelled: RunRecord[] = [];

  for (const run of runs) {
    if (run.execution) {
      const hadCost = executions.get(run.execution) ?? false;
      executions.set(
        run.execution,
        hadCost || typeof run.costUsd === "number",
      );
    } else {
      unlabelled.push(run);
    }
  }

  unlabelled.sort(
    (a, b) => Date.parse(a.generatedAt) - Date.parse(b.generatedAt),
  );
  const clusters: Array<{ last: number; hasCost: boolean }> = [];
  for (const run of unlabelled) {
    const time = Date.parse(run.generatedAt);
    if (!Number.isFinite(time)) continue;
    const hasCost = typeof run.costUsd === "number";
    const current = clusters[clusters.length - 1];
    if (!current || time - current.last > INVOCATION_GAP_MS) {
      clusters.push({ last: time, hasCost });
    } else {
      current.last = Math.max(current.last, time);
      current.hasCost = current.hasCost || hasCost;
    }
  }

  const labelled = [...executions.values()];
  return {
    invocations: labelled.length + clusters.length,
    costedInvocations:
      labelled.filter(Boolean).length + clusters.filter((c) => c.hasCost).length,
  };
}

/**
 * Builds a comparator for the runs page; non-date sorts stay grouped by date
 * and order runs within each day.
 *
 * @param sort Requested sort order.
 * @returns Comparator over run records.
 */
function runComparator(sort: RunSort): (a: RunRecord, b: RunRecord) => number {
  const time = (run: RunRecord) => {
    const parsed = Date.parse(run.generatedAt);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const source = (run: RunRecord) =>
    `${run.sourceId} ${run.sourceName ?? ""}`.toLowerCase();
  const cost = (run: RunRecord) =>
    typeof run.costUsd === "number" ? run.costUsd : -1;
  const duration = (run: RunRecord) =>
    typeof run.durationMs === "number" ? run.durationMs : -1;
  const published = (run: RunRecord) =>
    typeof run.counts?.published === "number" ? run.counts.published : -1;
  const tieBreak = (a: RunRecord, b: RunRecord) =>
    a.runId.localeCompare(b.runId);

  if (sort === "date_asc") {
    return (a, b) => time(a) - time(b) || tieBreak(a, b);
  }
  if (sort === "date_desc") {
    return (a, b) => time(b) - time(a) || tieBreak(a, b);
  }

  return (a, b) => {
    const dateOrder = time(b) - time(a);
    if (dateOrder !== 0) return dateOrder;

    if (sort === "source_asc") {
      return source(a).localeCompare(source(b)) || tieBreak(a, b);
    }
    if (sort === "source_desc") {
      return source(b).localeCompare(source(a)) || tieBreak(a, b);
    }
    if (sort === "cost_desc") {
      return cost(b) - cost(a) || tieBreak(a, b);
    }
    if (sort === "cost_asc") {
      return cost(a) - cost(b) || tieBreak(a, b);
    }
    if (sort === "duration_desc") {
      return duration(b) - duration(a) || tieBreak(a, b);
    }
    if (sort === "duration_asc") {
      return duration(a) - duration(b) || tieBreak(a, b);
    }
    if (sort === "published_desc") {
      return published(b) - published(a) || tieBreak(a, b);
    }
    return published(a) - published(b) || tieBreak(a, b);
  };
}

/**
 * Returns one page of recorded runs with all-time spend and invocation
 * averages for the Runs admin page.
 */
export const listRuns = onCall(async (request) => {
  await requireAdmin(request);
  const input = RunsPageSchema.parse(request.data ?? {});

  const snapshot = await db.collection("runs").get();
  const all = snapshot.docs.map((document) => document.data() as RunRecord);

  const costedRuns = all.filter((run) => typeof run.costUsd === "number");
  const totalCost = costedRuns.reduce(
    (sum, run) => sum + (run.costUsd ?? 0),
    0,
  );
  const promptTokens = all.reduce(
    (sum, run) => sum + (run.usage?.promptTokens ?? 0),
    0,
  );
  const completionTokens = all.reduce(
    (sum, run) => sum + (run.usage?.completionTokens ?? 0),
    0,
  );
  const { invocations, costedInvocations } = invocationSummary(all);

  const needle = input.query.trim().toLowerCase();
  const filtered = all
    .filter((run) => {
      if (!needle) return true;
      return [
        run.runId,
        run.sourceId,
        run.sourceName,
        run.execution,
        run.generatedAt,
      ].some((value) => String(value ?? "").toLowerCase().includes(needle));
    })
    .sort(runComparator(input.sort));

  const totalRuns = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalRuns / input.pageSize));
  const page = Math.min(Math.max(1, input.page), totalPages);
  const start = (page - 1) * input.pageSize;
  const runs = filtered.slice(start, start + input.pageSize);
  const filteredCostUsd = filtered.reduce(
    (sum, run) => sum + (typeof run.costUsd === "number" ? run.costUsd : 0),
    0,
  );

  return {
    runs,
    page,
    pageSize: input.pageSize,
    totalRuns,
    totalPages,
    filteredCostUsd,
    allTime: {
      runCount: all.length,
      costedRunCount: costedRuns.length,
      costUsd: totalCost,
      promptTokens,
      completionTokens,
      invocations,
      costedInvocations,
      avgCostPerRun:
        costedRuns.length > 0 ? totalCost / costedRuns.length : null,
      avgCostPerInvocation:
        costedInvocations > 0 ? totalCost / costedInvocations : null,
    },
  };
});

let tokenCache: { token: string; expiresAt: number } | null = null;

/**
 * Returns an access token for the function's service account.
 *
 * @returns OAuth token from the metadata server.
 */
async function metadataToken(): Promise<string> {
  if (tokenCache && Date.now() < tokenCache.expiresAt) return tokenCache.token;

  const response = await fetch(
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
    { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(5_000) },
  );

  if (!response.ok) {
    throw new HttpsError(
      "failed-precondition",
      "no service account token; manual runs only work in the deployed function",
    );
  }

  const payload = (await response.json()) as {
    access_token: string;
    expires_in: number;
  };

  tokenCache = {
    token: payload.access_token,
    expiresAt: Date.now() + (payload.expires_in - 60) * 1000,
  };

  return payload.access_token;
}

/**
 * Starts a pipeline run now, for every enabled source or just one.
 */
export const triggerRun = onCall(async (request) => {
  const actor = await requireAdmin(request);
  const input = z
    .object({ sourceId: z.string().min(1).max(48).optional() })
    .parse(request.data ?? {});

  const project = process.env.GCLOUD_PROJECT ?? "wm-baby-groups";
  const region = process.env.WM_RUN_REGION ?? "europe-west2";
  const job = process.env.WM_RUN_JOB ?? "wm-baby-groups-pipeline";

  const body = input.sourceId
    ? {
        overrides: {
          containerOverrides: [
            { env: [{ name: "WM_SOURCES", value: input.sourceId }] },
          ],
        },
      }
    : {};

  const response = await fetch(
    `https://${region}-run.googleapis.com/apis/run.googleapis.com/v1/namespaces/${project}/jobs/${job}:run`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${await metadataToken()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    },
  );

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new HttpsError("internal", `could not start the run: ${response.status} ${detail}`);
  }

  const execution = (await response.json()) as {
    metadata?: { name?: string };
  };
  const name = execution.metadata?.name ?? "";

  await audit(actor, "run.trigger", input.sourceId ?? "all", null, name);

  return { execution: name, sourceId: input.sourceId ?? null };
});

const SlotSchema = z.object({
  start: z.string().regex(TIME_PATTERN),
  end: z.string().regex(TIME_PATTERN).optional(),
});

const CreateListingSchema = z.object({
  submissionId: z.string().min(1).optional(),
  title: z.string().min(1).max(200),
  description: z.string().max(4000).default(""),
  venueName: z.string().min(1).max(160),
  addressLines: z.array(z.string().min(1)).default([]),
  postcode: z.string().regex(POSTCODE_REGEX),
  schedule: z
    .union([
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        start: z.string().regex(TIME_PATTERN),
        end: z.string().regex(TIME_PATTERN).optional(),
      }),
      z.object({
        days: z.array(z.enum(WEEKDAY_CODES)).min(1),
        slots: z.array(SlotSchema).min(1),
        termTimeOnly: z.boolean().default(false),
      }),
      z.object({
        monthly: z.object({
          start: z.string().regex(TIME_PATTERN),
          end: z.string().regex(TIME_PATTERN).optional(),
          nth: z.number().int().min(1).max(5).optional(),
          weekday: z.enum(WEEKDAY_CODES).optional(),
          day: z.number().int().min(1).max(31).optional(),
          termTimeOnly: z.boolean().default(false),
        }),
      }),
    ])
    .nullable()
    .default(null),
  ages: z
    .object({
      minMonths: z.number().int().min(0).max(300),
      maxMonths: z.number().int().min(0).max(300),
    })
    .nullable()
    .default(null),
  price: z
    .object({ label: z.string().min(1), isFree: z.boolean() })
    .default({ label: "Not stated", isFree: false }),
  tags: z.array(z.string()).default([]),
  contact: z
    .object({
      phone: z.string().min(6).optional(),
      email: z.string().email().optional(),
    })
    .optional(),
  bookingUrl: z.string().trim().min(1).max(300).optional(),
  sourceId: z.string().min(1).max(80).default("manual"),
  sourceUrl: z.string().url().optional(),
  sourceName: z.string().min(1).max(120).default("Manual entry"),
});

interface GeoResult {
  lat: number;
  lng: number;
  district: string;
}

/**
 * Resolves a postcode to coordinates and its district.
 *
 * @param postcode UK postcode.
 * @returns Coordinates and district, or null when it does not resolve.
 */
async function geocode(postcode: string): Promise<GeoResult | null> {
  const response = await fetch(
    `https://api.postcodes.io/postcodes/${encodeURIComponent(postcode.replace(/\s+/g, ""))}`,
    { signal: AbortSignal.timeout(10_000) },
  );
  if (!response.ok) return null;

  const payload = (await response.json()) as {
    result?: { latitude: number; longitude: number; admin_district: string };
  };
  if (!payload.result) return null;

  return {
    lat: payload.result.latitude,
    lng: payload.result.longitude,
    district: payload.result.admin_district,
  };
}

/**
 * Length of a time range in minutes.
 *
 * @param start `HH:MM`.
 * @param end `HH:MM`, when known.
 * @returns Positive minutes, or undefined when the end is missing or unusable.
 */
function minutesBetween(start: string, end?: string): number | undefined {
  if (!end) return undefined;
  const minutes = (value: string) => {
    const [hours, mins] = value.split(":").map(Number);
    return hours * 60 + mins;
  };
  const duration = minutes(end) - minutes(start);
  return duration > 0 ? duration : undefined;
}

/**
 * Creates a record from the admin form, applying the same publication gate as
 * the pipeline.
 */
export const createListing = onCall(async (request) => {
  const actor = await requireAdmin(request);
  const input = CreateListingSchema.parse(request.data ?? {});

  const unknownTags = input.tags.filter((tag) => !(tag in TAGS));
  if (unknownTags.length > 0) {
    throw new HttpsError(
      "invalid-argument",
      `unknown tag(s): ${unknownTags.join(", ")}`,
    );
  }

  const sourceId = input.sourceId;
  let sourceName = "Manual entry";
  let sourceUrl = input.sourceUrl;

  if (sourceId !== "manual") {
    const sourceSnapshot = await db.doc(`sources/${sourceId}`).get();
    if (!sourceSnapshot.exists) {
      throw new HttpsError("invalid-argument", `unknown source: ${sourceId}`);
    }
    const source = sourceSnapshot.data() as { name?: string; url?: string };
    sourceName = source.name?.trim() || sourceId;
    sourceUrl = source.url?.trim();
  }

  if (!sourceUrl) {
    throw new HttpsError(
      "invalid-argument",
      "source link is required for manual entry",
    );
  }

  const geo = await geocode(input.postcode);
  if (!geo) {
    throw new HttpsError(
      "invalid-argument",
      `postcode ${input.postcode} did not resolve; check it and try again`,
    );
  }

  const borough = boroughFromDistrict(geo.district);
  if (!borough) {
    throw new HttpsError(
      "invalid-argument",
      `${input.postcode} is outside the seven boroughs (${geo.district})`,
    );
  }

  const schedule = input.schedule
    ? "date" in input.schedule
      ? buildOneOffSchedule(
          `${input.schedule.date}T${input.schedule.start}`,
          minutesBetween(input.schedule.start, input.schedule.end),
        )
      : "monthly" in input.schedule
        ? buildMonthlySchedule(input.schedule.monthly)
        : buildSchedule({
            days: input.schedule.days,
            slots: input.schedule.slots,
            termTimeOnly: input.schedule.termTimeOnly,
          })
    : null;

  if (input.schedule && !schedule) {
    throw new HttpsError("invalid-argument", "the times are not usable");
  }

  const decision = decidePublication({
    hasSchedule: Boolean(schedule),
    hasContact: Boolean(input.contact?.phone || input.contact?.email),
    geo,
    availability: "public",
    schemaValid: true,
    locationPrecision: input.addressLines.length > 0 ? "address" : "postcode",
    hasAgeRange: Boolean(input.ages),
  });

  const now = new Date().toISOString();
  const today = now.slice(0, 10);

  const firstStart =
    schedule && input.schedule
      ? "date" in input.schedule
        ? input.schedule.start
        : "monthly" in input.schedule
          ? input.schedule.monthly.start
          : [...input.schedule.slots].sort((a, b) => a.start.localeCompare(b.start))[0]
              .start
      : null;

  const id =
    schedule && input.schedule && firstStart
      ? listingIdFor({
          venueName: input.venueName,
          postcode: input.postcode,
          title: input.title,
          days:
            "date" in input.schedule || "monthly" in input.schedule
              ? []
              : input.schedule.days,
          start: firstStart,
          ...("date" in input.schedule ? { date: input.schedule.date } : {}),
          ...("monthly" in input.schedule
            ? { recurrence: schedule.rrule ?? "" }
            : {}),
        })
      : createHash("sha1")
          .update(`manual|${input.venueName}|${input.postcode}|${input.title}`)
          .digest("hex")
          .slice(0, 16);

  const listing = ListingSchema.safeParse({
    id,
    kind: "session",
    title: input.title,
    description: input.description,
    schedule,
    venue: {
      name: input.venueName,
      addressLines:
        input.addressLines.length > 0 ? input.addressLines : [input.postcode],
      postcode: input.postcode,
      borough,
      lat: geo.lat,
      lng: geo.lng,
    },
    price: input.price,
    ...(input.bookingUrl ? { bookingUrl: input.bookingUrl } : {}),
    sourceUrl,
    sourceName,
    ...(input.contact ? { contact: input.contact } : {}),
    tags: input.tags,
    ages: input.ages,
    status: decision.status,
    locationPrecision: input.addressLines.length > 0 ? "address" : "postcode",
    flagged: decision.flagged,
    ...(decision.flagReasons.length > 0
      ? { flagReasons: decision.flagReasons }
      : {}),
    ...(decision.reviewReasons.length > 0
      ? { reviewReasons: decision.reviewReasons }
      : {}),
    lastVerifiedAt: today,
  });

  if (!listing.success) {
    throw new HttpsError(
      "invalid-argument",
      listing.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; "),
    );
  }

  const record = {
    id,
    sourceId,
    listing: listing.data,
    firstSeenAt: now,
    lastSeenAt: now,
    lastRunId: "manual",
    missCount: 0,
    review: { status: "approved", by: actor, at: now },
    updatedAt: now,
  };

  await db.doc(`listings/${id}`).set(record);
  await audit(actor, "create", id, null, listing.data);

  if (input.submissionId) {
    await db.doc(`submissions/${input.submissionId}`).set(
      { status: "converted", listingId: id, resolvedBy: actor, resolvedAt: now },
      { merge: true },
    );
  }

  return { id, status: decision.status, reviewReasons: decision.reviewReasons };
});

const SubmissionSchema = z.object({
  title: z.string().min(3).max(160),
  description: z.string().min(10).max(2000),
  datesTimes: z.string().min(3).max(500),
  webLink: z.string().url().or(z.literal("")).default(""),
  tags: z.array(z.string()).max(6).default([]),
  venueName: z.string().max(160).default(""),
  addressLines: z.array(z.string().max(160)).max(8).default([]),
  postcode: z.string().max(16).default(""),
  /** Honeypot: real people leave this empty. */
  website: z.string().max(0).optional(),
});

/**
 * Applies a simple per-IP limit to public submissions.
 *
 * @param key Hashed client address.
 * @throws When the caller has already made five submissions this hour.
 */
async function enforceRateLimit(key: string): Promise<void> {
  const reference = db.doc(`submissionRate/${key}`);
  const now = Date.now();

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const windowStart = (snapshot.data()?.windowStart as number | undefined) ?? 0;
    const count = (snapshot.data()?.count as number | undefined) ?? 0;

    if (now - windowStart > 3_600_000) {
      transaction.set(reference, { windowStart: now, count: 1 });
      return;
    }

    if (count >= 5) {
      throw new HttpsError(
        "resource-exhausted",
        "too many suggestions from here; try again later",
      );
    }

    transaction.set(reference, { windowStart, count: count + 1 });
  });
}

/**
 * Accepts a suggestion from the public form. Anonymous by design; every
 * submission waits for review before it can become a listing.
 */
export const submitListing = onCall(async (request) => {
  const input = SubmissionSchema.parse(request.data ?? {});

  // A filled honeypot is a bot: accept quietly and store nothing.
  if (input.website) return { id: "ignored" };

  const unknownTags = input.tags.filter((tag) => !(tag in TAGS));
  if (unknownTags.length > 0) {
    throw new HttpsError(
      "invalid-argument",
      `unknown tag(s): ${unknownTags.join(", ")}`,
    );
  }

  const ip = request.rawRequest.ip ?? "unknown";
  await enforceRateLimit(createHash("sha256").update(ip).digest("hex").slice(0, 24));

  const reference = db.collection("submissions").doc();
  const now = new Date().toISOString();

  await reference.set({
    title: input.title,
    description: input.description,
    datesTimes: input.datesTimes,
    webLink: input.webLink || null,
    tags: input.tags,
    venueName: input.venueName,
    addressLines: input.addressLines,
    postcode: input.postcode,
    status: "pending",
    createdAt: now,
  });

  return { id: reference.id };
});

/**
 * Lists suggestions waiting for a decision.
 */
export const listSubmissions = onCall(async (request) => {
  await requireAdmin(request);

  const snapshot = await db
    .collection("submissions")
    .where("status", "==", "pending")
    .limit(200)
    .get();

  const submissions = snapshot.docs
    .map((document) => ({ id: document.id, ...document.data() }))
    .sort((a, b) =>
      String((b as { createdAt?: string }).createdAt ?? "").localeCompare(
        String((a as { createdAt?: string }).createdAt ?? ""),
      ),
    );

  return { submissions };
});

/**
 * Dismisses a suggestion without creating a record.
 */
export const dismissSubmission = onCall(async (request) => {
  const actor = await requireAdmin(request);
  const { id } = z.object({ id: z.string().min(1) }).parse(request.data ?? {});

  const reference = db.doc(`submissions/${id}`);
  const snapshot = await reference.get();
  if (!snapshot.exists) throw new HttpsError("not-found", "submission not found");

  await reference.set(
    { status: "rejected", resolvedBy: actor, resolvedAt: new Date().toISOString() },
    { merge: true },
  );
  await audit(actor, "submission.reject", id, snapshot.data(), null);

  return { dismissed: id };
});

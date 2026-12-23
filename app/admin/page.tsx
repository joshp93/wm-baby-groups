"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { AddressSearchField } from "@/components/address-search-field";
import { AdminHeader } from "@/components/admin-header";
import { FilterBar } from "@/components/filter-bar";
import {
  listingMatchesDate,
  listingMatchesDay,
  listingMatchesTime,
  matchesFilters,
} from "@/lib/listings";
import { ListingSchema, type Listing } from "@/lib/schema";
import { buildMonthlySchedule, buildSchedule } from "@/lib/schedule-build";
import { TAGS } from "@/lib/tags";
import type { Filters } from "@/lib/types";
import { auth, functions } from "./firebase";

interface StoredListing {
  id: string;
  sourceId: string;
  listing: Listing;
  firstSeenAt: string;
  lastSeenAt: string;
  missCount: number;
  review?: { status: string; by?: string; at?: string; note?: string };
  updatedAt: string;
}

interface SourceOption {
  id: string;
  name: string;
}

interface Draft {
  sourceId: string;
  title: string;
  description: string;
  venueName: string;
  addressLines: string;
  postcode: string;
  days: string[];
  slotsByDay: Record<string, Array<{ start: string; end: string }>>;
  /** Present when the record repeats monthly rather than weekly. */
  monthly?: { rrule: string; start: string; end: string };
  tags: string[];
  priceLabel: string;
  priceFree: boolean;
  agesMin: string;
  agesMax: string;
  phone: string;
  email: string;
  website: string;
  bookingUrl: string;
}

const DAYS: Array<[string, string]> = [
  ["MO", "Mon"],
  ["TU", "Tue"],
  ["WE", "Wed"],
  ["TH", "Thu"],
  ["FR", "Fri"],
  ["SA", "Sat"],
  ["SU", "Sun"],
];

const EMPTY_LIST_FILTERS: Filters = {
  query: "",
  days: [],
  date: null,
  timeFrom: null,
  timeTo: null,
  ageBand: null,
  freeOnly: false,
  tags: [],
  location: null,
  radiusMiles: 5,
};

const callWhoami = httpsCallable<unknown, { email: string | null; admin: boolean }>(
  functions,
  "whoami",
);
const callQueue = httpsCallable<{ status: string; limit: number }, { records: StoredListing[] }>(
  functions,
  "queue",
);
const callSave = httpsCallable<
  { id: string; listing: Listing; sourceId?: string },
  { changedFields: string[] }
>(functions, "save");
const callListSources = httpsCallable<
  unknown,
  { sources: Array<{ id: string; name: string }> }
>(functions, "listSources");
const callReview = httpsCallable<{ id: string; decision: "approve" | "reject" | "reopen" }>(
  functions,
  "review",
);
const callRemove = httpsCallable<{ id: string }, { deleted: string }>(functions, "remove");

/**
 * Converts a listing into editable form state.
 *
 * @param listing Stored listing.
 * @returns Form draft.
 */
function toDraft(listing: Listing, sourceId = ""): Draft {
  const rule = listing.schedule?.rrule;
  const monthly = Boolean(rule && /FREQ=MONTHLY/i.test(rule));
  const days =
    rule && !monthly ? (/BYDAY=([A-Z,]+)/.exec(rule)?.[1].split(",") ?? []) : [];

  const defaultSlot = (() => {
    if (!listing.schedule) return [{ start: "", end: "" }];
    if (listing.schedule.slots?.length) {
      return listing.schedule.slots.map((slot) => ({
        start: slot.start,
        end: slot.end ?? "",
      }));
    }
    const start = listing.schedule.dtstart.slice(11, 16);
    if (listing.schedule.durationMins === undefined) {
      return [{ start, end: "" }];
    }
    const [hours, minutes] = start.split(":").map(Number);
    const total = hours * 60 + minutes + listing.schedule.durationMins;
    const end = `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(
      total % 60,
    ).padStart(2, "0")}`;
    return [{ start, end }];
  })();

  const sourceSlots = (listing.schedule?.slotsByDay ?? {}) as Record<
    string,
    Array<{ start: string; end?: string }>
  >;
  const slotsByDay: Record<string, Array<{ start: string; end: string }>> = {};
  for (const day of days) {
    const source = sourceSlots[day];
    slotsByDay[day] = source
      ? source.map((slot) => ({ start: slot.start, end: slot.end ?? "" }))
      : [...defaultSlot];
  }

  return {
    sourceId,
    title: listing.title,
    description: listing.description,
    venueName: listing.venue.name,
    addressLines: listing.venue.addressLines.join("\n"),
    postcode: listing.venue.postcode,
    days,
    slotsByDay,
    ...(monthly
      ? {
          monthly: {
            rrule: rule ?? "",
            start: defaultSlot[0].start,
            end: defaultSlot[0].end,
          },
        }
      : {}),
    tags: [...listing.tags],
    priceLabel: listing.price.label,
    priceFree: listing.price.isFree,
    agesMin: listing.ages ? String(listing.ages.minMonths) : "",
    agesMax: listing.ages ? String(listing.ages.maxMonths) : "",
    phone: listing.contact?.phone ?? "",
    email: listing.contact?.email ?? "",
    website: listing.contact?.website ?? "",
    bookingUrl: listing.bookingUrl ?? "",
  };
}
/**
 * Applies a draft back onto a listing.
 *
 * @param listing Original listing.
 * @param draft Edited form state.
 * @returns The updated listing.
 */
function fromDraft(listing: Listing, draft: Draft): Listing {
  const usableDays = draft.days.filter((day) =>
    (draft.slotsByDay[day] ?? []).some((slot) => Boolean(slot.start)),
  );

  const monthlySchedule = (() => {
    if (!draft.monthly || usableDays.length > 0) return null;
    const nth = /BYDAY=(\d)([A-Z]{2})/i.exec(draft.monthly.rrule);
    const day = /BYMONTHDAY=(\d{1,2})/i.exec(draft.monthly.rrule);

    return buildMonthlySchedule({
      start: draft.monthly.start,
      end: draft.monthly.end,
      ...(nth ? { nth: Number(nth[1]), weekday: nth[2].toUpperCase() } : {}),
      ...(day ? { day: Number(day[1]) } : {}),
      termTimeOnly: listing.schedule?.termTimeOnly ?? false,
    });
  })();

  const schedule = monthlySchedule
    ? monthlySchedule
    : usableDays.length > 0
      ? buildSchedule({
          days: usableDays,
          slotsByDay: draft.slotsByDay,
          termTimeOnly: listing.schedule?.termTimeOnly ?? false,
        })
      : null;

  const minMonths = draft.agesMin.trim() === "" ? null : Number(draft.agesMin);
  const maxMonths = draft.agesMax.trim() === "" ? null : Number(draft.agesMax);
  const ages =
    minMonths !== null &&
    maxMonths !== null &&
    Number.isFinite(minMonths) &&
    Number.isFinite(maxMonths) &&
    minMonths <= maxMonths
      ? { minMonths, maxMonths }
      : null;

  const contact = {
    ...(draft.phone.trim() ? { phone: draft.phone.trim() } : {}),
    ...(draft.email.trim() ? { email: draft.email.trim() } : {}),
    ...(draft.website.trim() ? { website: draft.website.trim() } : {}),
  };

  const base = { ...listing };
  delete base.bookingUrl;

  return {
    ...base,
    title: draft.title.trim(),
    description: draft.description,
    schedule,
    tags: draft.tags,
    price: {
      label: draft.priceLabel.trim() || "Not stated",
      isFree: draft.priceFree,
    },
    ages,
    ...(draft.bookingUrl.trim()
      ? { bookingUrl: draft.bookingUrl.trim() }
      : {}),
    contact: Object.keys(contact).length > 0 ? contact : undefined,
    venue: {
      ...listing.venue,
      name: draft.venueName.trim(),
      addressLines: draft.addressLines
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
      postcode: draft.postcode.trim().toUpperCase(),
    },
  };
}

/**
 * Admin listings: sign in, fix a record, approve or reject it.
 *
 * @returns The admin page.
 */
function AdminPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [isAdmin, setIsAdmin] = useState(false);
  const [records, setRecords] = useState<StoredListing[]>([]);
  const [sources, setSources] = useState<SourceOption[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [edits, setEdits] = useState<{ id: string; draft: Draft } | null>(null);
  const [filter, setFilter] = useState<"needs_review" | "all">("all");
  const filterRef = useRef<"needs_review" | "all">("all");
  const sourceFilter = searchParams.get("sourceId") || null;
  const [listFilters, setListFilters] = useState<Filters>(EMPTY_LIST_FILTERS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [signInMessage, setSignInMessage] = useState<string | null>(null);
  const [newTag, setNewTag] = useState("");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const sourceNameById = useMemo(() => {
    const names = new Map<string, string>();
    for (const record of records) {
      if (!names.has(record.sourceId)) {
        names.set(record.sourceId, record.listing.sourceName || record.sourceId);
      }
    }
    if (sourceFilter && !names.has(sourceFilter)) {
      names.set(sourceFilter, sourceFilter);
    }
    return names;
  }, [records, sourceFilter]);

  const filteredRecords = useMemo(
    () =>
      records.filter((record) => {
        if (sourceFilter && record.sourceId !== sourceFilter) return false;
        if (
          listFilters.days.length > 0 &&
          !listFilters.days.some((day) =>
            listingMatchesDay(record.listing, day),
          )
        ) {
          return false;
        }
        if (
          listFilters.date !== null &&
          !listingMatchesDate(record.listing, listFilters.date)
        ) {
          return false;
        }
        if (
          (listFilters.timeFrom !== null || listFilters.timeTo !== null) &&
          !listingMatchesTime(
            record.listing,
            listFilters.timeFrom,
            listFilters.timeTo,
          )
        ) {
          return false;
        }
        return matchesFilters(record.listing, listFilters);
      }),
    [records, sourceFilter, listFilters],
  );

  const changeSourceFilter = (next: string | null) => {
    const params = new URLSearchParams(searchParams.toString());
    if (next) params.set("sourceId", next);
    else params.delete("sourceId");
    const query = params.toString();
    router.replace(query ? `/admin?${query}` : "/admin", { scroll: false });
  };

  const selected =
    filteredRecords.find((record) => record.id === selectedId) ??
    filteredRecords[0] ??
    null;

  const draft = useMemo<Draft | null>(() => {
    if (!selected) return null;
    return edits?.id === selected.id
      ? edits.draft
      : toDraft(selected.listing, selected.sourceId);
  }, [selected, edits]);

  const sourceChoices = useMemo(() => {
    const options = [...sources];
    if (!options.some((source) => source.id === "manual")) {
      options.push({ id: "manual", name: "Manual entry" });
    }
    if (
      selected &&
      !options.some((source) => source.id === selected.sourceId)
    ) {
      options.push({
        id: selected.sourceId,
        name: selected.listing.sourceName || selected.sourceId,
      });
    }
    return options.sort((a, b) => a.name.localeCompare(b.name));
  }, [sources, selected]);

  const setDraft = (next: Draft) => {
    if (selected) setEdits({ id: selected.id, draft: next });
  };

  const refresh = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const [queueResult, sourcesResult] = await Promise.all([
        callQueue({ status: filterRef.current, limit: 500 }),
        callListSources(),
      ]);
      setRecords(queueResult.data.records);
      setSources(
        sourcesResult.data.sources.map((source) => ({
          id: source.id,
          name: source.name,
        })),
      );
      setSelectedId((current) =>
        current &&
        queueResult.data.records.some((record) => record.id === current)
          ? current
          : queueResult.data.records[0]?.id ?? null,
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "could not load queue");
    } finally {
      setBusy(false);
    }
  }, []);

  const changeFilter = (next: "needs_review" | "all") => {
    filterRef.current = next;
    setFilter(next);
    void refresh();
  };

  useEffect(() => {
    return onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setRecords([]);
      setSelectedId(null);
      setEdits(null);

      if (!nextUser) {
        setIsAdmin(false);
        return;
      }

      try {
        const who = await callWhoami();
        setIsAdmin(who.data.admin);
        if (who.data.admin) await refresh();
      } catch {
        setIsAdmin(false);
      }
    });
  }, [refresh]);


  const handleSignIn = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch {
      setError("sign-in failed — check the email and password");
    }
  };

  const handleReset = async () => {
    if (!email) {
      setError("enter your email first");
      return;
    }
    setError(null);
    setSignInMessage(null);
    try {
      await sendPasswordResetEmail(auth, email);
      setSignInMessage("reset email sent — check your inbox");
    } catch {
      setError("could not send the reset email");
    }
  };

  const handleSave = async () => {
    if (!selected || !draft) return;
    setBusy(true);
    setError(null);
    setNotice(null);

    const updated = fromDraft(selected.listing, draft);
    const parsed = ListingSchema.safeParse(updated);
    if (!parsed.success) {
      setError(
        parsed.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; "),
      );
      setBusy(false);
      return;
    }

    try {
      const result = await callSave({
        id: selected.id,
        listing: parsed.data,
        ...(draft.sourceId && draft.sourceId !== selected.sourceId
          ? { sourceId: draft.sourceId }
          : {}),
      });
      setNotice(
        result.data.changedFields.length === 0
          ? "no changes"
          : `saved: ${result.data.changedFields.join(", ")}`,
      );
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "save failed");
    } finally {
      setBusy(false);
    }
  };

  const handleReview = async (decision: "approve" | "reject" | "reopen") => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await callReview({ id: selected.id, decision });
      setNotice(`${decision}d`);
      setSelectedId(null);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "review failed");
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    if (!selected) return;
    if (!window.confirm("Delete this record permanently?")) return;
    setBusy(true);
    setError(null);
    try {
      await callRemove({ id: selected.id });
      setNotice("deleted");
      setSelectedId(null);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "delete failed");
    } finally {
      setBusy(false);
    }
  };

  const handleExport = () => {
    if (!selected) return;
    const blob = new Blob([JSON.stringify(selected, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${selected.id}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  if (user === undefined) {
    return <p className="p-8 text-sm text-stone-500">Checking sign-in…</p>;
  }

  if (!user) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <form
          onSubmit={handleSignIn}
          className="w-full max-w-sm space-y-3 rounded-2xl border border-stone-200 bg-white p-6"
        >
          <h1 className="text-lg font-semibold text-stone-900">Admin sign-in</h1>
          <p className="text-xs text-stone-500">
            Listings for West Midlands baby groups.
          </p>
          <label className="block text-xs font-medium text-stone-600">
            Email
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
              required
            />
          </label>
          <label className="block text-xs font-medium text-stone-600">
            Password
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
              required
            />
          </label>
          {error ? <p className="text-xs text-red-600">{error}</p> : null}
          {signInMessage ? (
            <p className="text-xs text-emerald-700">{signInMessage}</p>
          ) : null}
          <button
            type="button"
            onClick={() => void handleReset()}
            className="w-full text-xs text-stone-500 underline"
          >
            Email me a reset link
          </button>
          <button
            type="submit"
            className="w-full rounded-lg bg-stone-900 px-3 py-2 text-sm font-semibold text-white"
          >
            Sign in
          </button>
        </form>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="p-8 text-sm text-stone-700">
        Signed in as {user.email}, which is not on the admin list.
        <button
          type="button"
          onClick={() => void signOut(auth)}
          className="ml-2 underline"
        >
          Sign out
        </button>
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col">
      <AdminHeader
        view="queue"
        title="Listings"
        email={user.email ?? ""}
        onSignOut={() => void signOut(auth)}
      >
        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
          {filteredRecords.length} {filter === "needs_review" ? "waiting" : "records"}
        </span>
        <div className="flex items-center gap-1 rounded-lg bg-stone-100 p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => changeFilter("needs_review")}
            className={`rounded-md px-2 py-1 font-medium ${
              filter === "needs_review" ? "bg-white text-stone-900 shadow-sm" : "text-stone-500"
            }`}
          >
            Needs review
          </button>
          <button
            type="button"
            onClick={() => changeFilter("all")}
            className={`rounded-md px-2 py-1 font-medium ${
              filter === "all" ? "bg-white text-stone-900 shadow-sm" : "text-stone-500"
            }`}
          >
            All listings
          </button>
        </div>
      </AdminHeader>

      <div className="flex min-h-0 flex-1">
        <aside className="w-80 shrink-0 overflow-y-auto border-r border-stone-200 bg-white">
          <div className="border-b border-stone-200 p-3">
            <Link
              href="/admin/new"
              className="flex items-center justify-center gap-1.5 rounded-lg bg-stone-900 px-3 py-2 text-xs font-semibold text-white hover:bg-stone-800"
            >
              + Add listing
            </Link>
          </div>
          <div className="border-b border-stone-200 px-4 py-3">
            <label className="block text-[11px] font-semibold tracking-wide text-stone-500 uppercase">
              Source
              <select
                value={sourceFilter ?? ""}
                onChange={(event) =>
                  changeSourceFilter(event.target.value || null)
                }
                className="mt-1.5 w-full rounded-lg border border-stone-200 bg-white px-2.5 py-2 text-xs font-medium text-stone-700 outline-none focus:border-teal-600"
              >
                <option value="">All sources</option>
                {[...sourceNameById.entries()].map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <FilterBar
            filters={listFilters}
            resultCount={filteredRecords.length}
            onChange={(patch) =>
              setListFilters((current) => ({ ...current, ...patch }))
            }
            onReset={() => setListFilters(EMPTY_LIST_FILTERS)}
            showLocation={false}
            resultSuffix=""
          />
          {filteredRecords.length === 0 ? (
            <p className="p-4 text-xs text-stone-500">
              {busy ? "Loading…" : filter === "needs_review" ? "Nothing waiting for review." : "No listings."}
            </p>
          ) : null}
          <ul>
            {filteredRecords.map((record) => (
              <li key={record.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(record.id)}
                  className={`w-full border-b border-stone-100 px-4 py-3 text-left text-sm ${
                    record.id === selected?.id ? "bg-teal-50" : "hover:bg-stone-50"
                  }`}
                >
                  <span className="block truncate font-medium text-stone-900">
                    {record.listing.title}
                  </span>
                  <span className="block truncate text-xs text-stone-500">
                    {record.listing.venue.name} · {record.listing.venue.borough}
                  </span>
                  {record.listing.status === "needs_review" &&
                  record.listing.reviewReasons?.[0] ? (
                    <span className="block truncate text-[11px] text-amber-700">
                      {record.listing.reviewReasons[0]}
                    </span>
                  ) : null}
                  {filter === "all" ? (
                    <span
                      className={`mt-1 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                        record.listing.status === "needs_review"
                          ? "bg-amber-50 text-amber-800"
                          : record.listing.status === "published"
                            ? "bg-emerald-50 text-emerald-800"
                            : "bg-stone-100 text-stone-500"
                      }`}
                    >
                      {record.listing.status}
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto p-6">
          {error ? (
            <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
              {notice}
            </p>
          ) : null}

          {!selected || !draft ? (
            <p className="text-sm text-stone-500">Select a record to review.</p>
          ) : (
            <div className="max-w-3xl space-y-4">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg bg-stone-50 p-3 text-xs text-stone-600">
                <div>
                  <dt className="font-semibold text-stone-500">Status</dt>
                  <dd>
                    {selected.listing.status}
                    {selected.listing.flagged ? " · flagged" : ""}
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold text-stone-500">Source</dt>
                  <dd>
                    <a
                      href={selected.listing.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="underline"
                    >
                      {selected.listing.sourceName}
                    </a>
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold text-stone-500">Record id</dt>
                  <dd className="font-mono">{selected.id}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-stone-500">Borough</dt>
                  <dd>{selected.listing.venue.borough}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-stone-500">First seen</dt>
                  <dd>{selected.firstSeenAt.slice(0, 10)}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-stone-500">Last seen</dt>
                  <dd>
                    {selected.lastSeenAt.slice(0, 10)} · {selected.missCount} miss
                    {selected.missCount === 1 ? "" : "es"}
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold text-stone-500">Last verified</dt>
                  <dd>{selected.listing.lastVerifiedAt}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-stone-500">Review</dt>
                  <dd>
                    {selected.review
                      ? `${selected.review.status}${selected.review.by ? ` by ${selected.review.by}` : ""}`
                      : "pending"}
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold text-stone-500">
                    Location precision
                  </dt>
                  <dd>{selected.listing.locationPrecision ?? "unknown"}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-stone-500">Kind</dt>
                  <dd>{selected.listing.kind}</dd>
                </div>
                {selected.listing.flagReasons?.length ? (
                  <div className="col-span-2">
                    <dt className="font-semibold text-stone-500">Flags</dt>
                    <dd className="text-amber-700">
                      {selected.listing.flagReasons.join(", ")}
                    </dd>
                  </div>
                ) : null}
                {selected.listing.reviewReasons?.length ? (
                  <div className="col-span-2">
                    <dt className="font-semibold text-stone-500">
                      Needs review because
                    </dt>
                    <dd>
                      <ul className="list-disc space-y-1 pl-4 text-amber-800">
                        {selected.listing.reviewReasons.map((reason, index) => (
                          <li key={index}>{reason}</li>
                        ))}
                      </ul>
                    </dd>
                  </div>
                ) : null}
              </dl>

              <label className="block text-xs font-medium text-stone-600">
                Title
                <input
                  value={draft.title}
                  onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                />
              </label>

              <label className="block text-xs font-medium text-stone-600">
                Source
                <select
                  value={draft.sourceId}
                  onChange={(event) =>
                    setDraft({ ...draft, sourceId: event.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm"
                >
                  {sourceChoices.map((source) => (
                    <option key={source.id} value={source.id}>
                      {source.name}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-[11px] font-normal text-stone-400">
                  Changing the source updates the listing&apos;s source link and name.
                </span>
              </label>

              <AddressSearchField
                onSelect={(location) =>
                  setDraft({
                    ...draft,
                    venueName: location.venueName || draft.venueName,
                    postcode: location.postcode || draft.postcode,
                    addressLines:
                      location.addressLines.length > 0
                        ? location.addressLines.join("\n")
                        : draft.addressLines,
                  })
                }
              />

              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-stone-600">
                  Venue
                  <input
                    value={draft.venueName}
                    onChange={(event) =>
                      setDraft({ ...draft, venueName: event.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block text-xs font-medium text-stone-600">
                  Postcode
                  <input
                    value={draft.postcode}
                    onChange={(event) =>
                      setDraft({ ...draft, postcode: event.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                  />
                </label>
              </div>

              <label className="block text-xs font-medium text-stone-600">
                Address lines (one per line)
                <textarea
                  value={draft.addressLines}
                  onChange={(event) =>
                    setDraft({ ...draft, addressLines: event.target.value })
                  }
                  rows={2}
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                />
              </label>

              <label className="block text-xs font-medium text-stone-600">
                Description (verbatim from the source)
                <textarea
                  value={draft.description}
                  onChange={(event) =>
                    setDraft({ ...draft, description: event.target.value })
                  }
                  rows={3}
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                />
              </label>

              <div className="grid grid-cols-3 gap-3">
                <label className="col-span-2 block text-xs font-medium text-stone-600">
                  Price
                  <input
                    value={draft.priceLabel}
                    onChange={(event) =>
                      setDraft({ ...draft, priceLabel: event.target.value })
                    }
                    placeholder="£3 per child"
                    className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="mt-5 flex items-center gap-2 text-xs font-medium text-stone-600">
                  <input
                    type="checkbox"
                    checked={draft.priceFree}
                    onChange={(event) =>
                      setDraft({ ...draft, priceFree: event.target.checked })
                    }
                  />
                  Free
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-medium text-stone-600">
                  Age from (months)
                  <input
                    type="number"
                    min={0}
                    max={300}
                    value={draft.agesMin}
                    onChange={(event) =>
                      setDraft({ ...draft, agesMin: event.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                  />
                </label>
                <label className="block text-xs font-medium text-stone-600">
                  Age to (months)
                  <input
                    type="number"
                    min={0}
                    max={300}
                    value={draft.agesMax}
                    onChange={(event) =>
                      setDraft({ ...draft, agesMax: event.target.value })
                    }
                    className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                  />
                </label>
              </div>

              <fieldset className="rounded-lg border border-stone-200 p-3">
                <legend className="px-1 text-xs font-medium text-stone-600">
                  Contact (only what the source prints)
                </legend>
                <div className="grid grid-cols-3 gap-3">
                  <label className="block text-xs text-stone-600">
                    Phone
                    <input
                      value={draft.phone}
                      onChange={(event) =>
                        setDraft({ ...draft, phone: event.target.value })
                      }
                      className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="block text-xs text-stone-600">
                    Email
                    <input
                      value={draft.email}
                      onChange={(event) =>
                        setDraft({ ...draft, email: event.target.value })
                      }
                      className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="block text-xs text-stone-600">
                    Website
                    <input
                      value={draft.website}
                      onChange={(event) =>
                        setDraft({ ...draft, website: event.target.value })
                      }
                      className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                    />
                  </label>
                </div>
              </fieldset>

              <label className="block text-xs font-medium text-stone-600">
                Booking link{" "}
                <span className="font-normal text-stone-400">(optional)</span>
                <input
                  value={draft.bookingUrl}
                  onChange={(event) =>
                    setDraft({ ...draft, bookingUrl: event.target.value })
                  }
                  placeholder="https://… or e.g. Pay on arrival"
                  className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                />
              </label>

              <fieldset className="rounded-lg border border-stone-200 p-3">
                <legend className="px-1 text-xs font-medium text-stone-600">
                  Sessions
                </legend>

                {draft.monthly ? (
                  <div className="space-y-2 text-xs text-stone-700">
                    <p className="font-medium text-stone-600">Recurring monthly</p>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-1">
                        Start
                        <input
                          type="time"
                          value={draft.monthly.start}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              monthly: { ...draft.monthly!, start: event.target.value },
                            })
                          }
                          className="rounded border border-stone-200 px-2 py-1"
                        />
                      </label>
                      <label
                        className="flex items-center gap-1"
                        title="Leave blank when the source gives no end time"
                      >
                        End (optional)
                        <input
                          type="time"
                          value={draft.monthly.end}
                          onChange={(event) =>
                            setDraft({
                              ...draft,
                              monthly: { ...draft.monthly!, end: event.target.value },
                            })
                          }
                          className="rounded border border-stone-200 px-2 py-1"
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDraft({ ...draft, monthly: undefined })}
                      className="text-[11px] text-teal-700 underline"
                    >
                      Switch to weekly days
                    </button>
                  </div>
                ) : null}

                <div
                  className={`flex flex-wrap gap-3 text-xs text-stone-700 ${draft.monthly ? "hidden" : ""}`}
                >
                  {DAYS.map(([code, label]) => (
                    <label key={code} className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={draft.days.includes(code)}
                        onChange={(event) => {
                          if (event.target.checked) {
                            setDraft({
                              ...draft,
                              days: [...draft.days, code],
                              slotsByDay: {
                                ...draft.slotsByDay,
                                [code]: draft.slotsByDay[code] ?? [
                                  { start: "", end: "" },
                                ],
                              },
                            });
                            return;
                          }

                          const slotsByDay = { ...draft.slotsByDay };
                          delete slotsByDay[code];
                          setDraft({
                            ...draft,
                            days: draft.days.filter((day) => day !== code),
                            slotsByDay,
                          });
                        }}
                      />
                      {label}
                    </label>
                  ))}
                </div>

                <div className={`mt-3 space-y-3 ${draft.monthly ? "hidden" : ""}`}>
                  {draft.days.length === 0 ? (
                    <p className="text-xs text-stone-500">No days selected.</p>
                  ) : null}
                  {draft.days.map((day) => {
                    const label = DAYS.find(([code]) => code === day)?.[1] ?? day;
                    const slots = draft.slotsByDay[day] ?? [];

                    return (
                      <div key={day} className="rounded border border-stone-200 p-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-stone-700">
                            {label}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                slotsByDay: {
                                  ...draft.slotsByDay,
                                  [day]: [...slots, { start: "", end: "" }],
                                },
                              })
                            }
                            className="text-[11px] text-teal-700 underline"
                          >
                            Add a time
                          </button>
                        </div>

                        <div className="mt-2 space-y-2">
                          {slots.map((slot, index) => (
                            <div
                              key={index}
                              className="flex items-center gap-2 text-xs text-stone-700"
                            >
                              <label className="flex items-center gap-1">
                                Start
                                <input
                                  type="time"
                                  value={slot.start}
                                  onChange={(event) => {
                                    const next = slots.map((entry, position) =>
                                      position === index
                                        ? { ...entry, start: event.target.value }
                                        : entry,
                                    );
                                    setDraft({
                                      ...draft,
                                      slotsByDay: {
                                        ...draft.slotsByDay,
                                        [day]: next,
                                      },
                                    });
                                  }}
                                  className="rounded border border-stone-200 px-2 py-1"
                                />
                              </label>
                              <label
                                className="flex items-center gap-1"
                                title="Leave blank when the source gives no end time"
                              >
                                End (optional)
                                <input
                                  type="time"
                                  value={slot.end}
                                  onChange={(event) => {
                                    const next = slots.map((entry, position) =>
                                      position === index
                                        ? { ...entry, end: event.target.value }
                                        : entry,
                                    );
                                    setDraft({
                                      ...draft,
                                      slotsByDay: {
                                        ...draft.slotsByDay,
                                        [day]: next,
                                      },
                                    });
                                  }}
                                  className="rounded border border-stone-200 px-2 py-1"
                                />
                              </label>
                              {slots.length > 1 ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDraft({
                                      ...draft,
                                      slotsByDay: {
                                        ...draft.slotsByDay,
                                        [day]: slots.filter(
                                          (_, position) => position !== index,
                                        ),
                                      },
                                    })
                                  }
                                  className="text-stone-500 underline"
                                >
                                  Remove
                                </button>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </fieldset>

              <fieldset className="rounded-lg border border-stone-200 p-3">
                <legend className="px-1 text-xs font-medium text-stone-600">Tags</legend>
                <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto text-[11px] text-stone-700">
                  {Object.keys(TAGS).map((tag) => (
                    <label key={tag} className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={draft.tags.includes(tag)}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            tags: event.target.checked
                              ? [...draft.tags, tag]
                              : draft.tags.filter((value) => value !== tag),
                          })
                        }
                      />
                      {tag}
                    </label>
                  ))}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {draft.tags
                    .filter((tag) => !(tag in TAGS))
                    .map((tag) => (
                      <span
                        key={tag}
                        className="flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800"
                      >
                        {tag}
                        <button
                          type="button"
                          aria-label={`Remove ${tag}`}
                          onClick={() =>
                            setDraft({
                              ...draft,
                              tags: draft.tags.filter((value) => value !== tag),
                            })
                          }
                          className="text-amber-700"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                </div>

                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    const tag = newTag.trim();
                    if (!tag || draft.tags.includes(tag)) return;
                    setDraft({ ...draft, tags: [...draft.tags, tag] });
                    setNewTag("");
                  }}
                  className="mt-3 flex items-center gap-2"
                >
                  <input
                    value={newTag}
                    onChange={(event) => setNewTag(event.target.value)}
                    placeholder="Add a tag outside the vocabulary"
                    className="w-64 rounded border border-stone-200 px-2 py-1 text-xs"
                  />
                  <button
                    type="submit"
                    className="text-[11px] font-semibold text-teal-700 underline"
                  >
                    Add tag
                  </button>
                </form>
              </fieldset>

              <div className="flex flex-wrap gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={busy}
                  className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  Save edits
                </button>
                <button
                  type="button"
                  onClick={() => void handleReview("approve")}
                  disabled={busy || !selected.listing.schedule}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  Approve
                </button>
                <button
                  type="button"
                  onClick={() => void handleReview("reject")}
                  disabled={busy}
                  className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-semibold text-stone-700 disabled:opacity-50"
                >
                  Reject
                </button>
                <button
                  type="button"
                  onClick={handleExport}
                  className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-semibold text-stone-700"
                >
                  Export JSON
                </button>
                <button
                  type="button"
                  onClick={() => void handleRemove()}
                  disabled={busy}
                  className="ml-auto rounded-lg border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-50"
                >
                  Delete
                </button>
              </div>

              {selected.listing.schedule ? null : (
                <p className="text-xs text-amber-700">
                  No day or time set — add one before approving.
                </p>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

/**
 * Admin listings page, wrapped in Suspense for static export search params.
 *
 * @returns The admin page.
 */
export default function AdminPage() {
  return (
    <Suspense
      fallback={<p className="p-8 text-sm text-stone-500">Checking sign-in…</p>}
    >
      <AdminPageContent />
    </Suspense>
  );
}










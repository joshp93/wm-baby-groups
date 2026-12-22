"use client";

import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { useCallback, useEffect, useState } from "react";
import { AddressSearchField } from "@/components/address-search-field";
import { AdminHeader } from "@/components/admin-header";
import { WEEKDAY_CODES } from "@/lib/schema";
import { TAGS } from "@/lib/tags";
import { auth, functions } from "../firebase";

interface Submission {
  id: string;
  title: string;
  description: string;
  datesTimes: string;
  webLink?: string | null;
  tags?: string[];
  venueName?: string;
  addressLines?: string[];
  postcode?: string;
  createdAt?: string;
}

interface SourceOption {
  id: string;
  name: string;
}

interface Form {
  submissionId?: string;
  title: string;
  description: string;
  venueName: string;
  addressLines: string;
  postcode: string;
  sourceId: string;
  mode: "recurring" | "oneoff" | "monthly" | "none";
  days: string[];
  date: string;
  monthlyKind: "nth" | "day";
  nth: string;
  monthlyWeekday: string;
  monthlyDay: string;
  start: string;
  end: string;
  termTimeOnly: boolean;
  minMonths: string;
  maxMonths: string;
  priceLabel: string;
  isFree: boolean;
  tags: string[];
  phone: string;
  email: string;
  bookingUrl: string;
  sourceUrl: string;
}

const EMPTY: Form = {
  title: "",
  description: "",
  venueName: "",
  addressLines: "",
  postcode: "",
  sourceId: "manual",
  mode: "recurring",
  days: [],
  date: "",
  monthlyKind: "nth",
  nth: "2",
  monthlyWeekday: "FR",
  monthlyDay: "1",
  start: "10:00",
  end: "11:00",
  termTimeOnly: false,
  minMonths: "",
  maxMonths: "",
  priceLabel: "Free",
  isFree: true,
  tags: [],
  phone: "",
  email: "",
  bookingUrl: "",
  sourceUrl: "",
};

const DAY_LABELS: Record<string, string> = {
  MO: "Mon",
  TU: "Tue",
  WE: "Wed",
  TH: "Thu",
  FR: "Fri",
  SA: "Sat",
  SU: "Sun",
};

const callWhoami = httpsCallable<unknown, { email: string | null; admin: boolean }>(
  functions,
  "whoami",
);
const callCreate = httpsCallable<unknown, { id: string; status: string }>(
  functions,
  "createListing",
);
const callSubmissions = httpsCallable<unknown, { submissions: Submission[] }>(
  functions,
  "listSubmissions",
);
const callListSources = httpsCallable<
  unknown,
  { sources: Array<{ id: string; name: string }> }
>(functions, "listSources");
const callDismiss = httpsCallable<unknown, { dismissed: string }>(
  functions,
  "dismissSubmission",
);

/**
 * Admin form for adding a record and working through public suggestions.
 *
 * @returns The new-record page.
 */
export default function NewListingPage() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [isAdmin, setIsAdmin] = useState(false);
  const [form, setForm] = useState<Form>(EMPTY);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [sources, setSources] = useState<SourceOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const refresh = useCallback(async () => {
    try {
      const [submissionsResult, sourcesResult] = await Promise.all([
        callSubmissions(),
        callListSources(),
      ]);
      setSubmissions(submissionsResult.data.submissions);
      setSources(
        sourcesResult.data.sources.map((source) => ({
          id: source.id,
          name: source.name,
        })),
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "could not load suggestions");
    }
  }, []);

  useEffect(() => {
    return onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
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
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch {
      setError("sign-in failed — check the email and password");
    }
  };

  const loadSubmission = (submission: Submission) => {
    setForm({
      ...EMPTY,
      submissionId: submission.id,
      title: submission.title,
      description: submission.description,
      venueName: submission.venueName ?? "",
      addressLines: (submission.addressLines ?? []).join("\n"),
      postcode: submission.postcode ?? "",
      tags: (submission.tags ?? []).filter((tag) => tag in TAGS),
      sourceUrl: submission.webLink ?? "",
      bookingUrl: submission.webLink ?? "",
    });
    setNotice(
      "suggestion loaded — check the dates, venue and postcode, then save",
    );
  };

  const dismiss = async (submission: Submission) => {
    if (!window.confirm(`Dismiss "${submission.title}"?`)) return;
    try {
      await callDismiss({ id: submission.id });
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "could not dismiss");
    }
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);

    const end = form.end ? { end: form.end } : {};
    const schedule =
      form.mode === "recurring"
        ? { days: form.days, slots: [{ start: form.start, ...end }], termTimeOnly: form.termTimeOnly }
        : form.mode === "oneoff"
          ? { date: form.date, start: form.start, ...end }
          : form.mode === "monthly"
            ? {
                monthly:
                  form.monthlyKind === "nth"
                    ? {
                        start: form.start,
                        ...end,
                        nth: Number(form.nth),
                        weekday: form.monthlyWeekday,
                        termTimeOnly: form.termTimeOnly,
                      }
                    : {
                        start: form.start,
                        ...end,
                        day: Number(form.monthlyDay),
                        termTimeOnly: form.termTimeOnly,
                      },
              }
            : null;

    const ages =
      form.minMonths || form.maxMonths
        ? {
            minMonths: Number(form.minMonths || 0),
            maxMonths: Number(form.maxMonths || form.minMonths || 0),
          }
        : null;

    try {
      const result = await callCreate({
        ...(form.submissionId ? { submissionId: form.submissionId } : {}),
        title: form.title,
        description: form.description,
        venueName: form.venueName,
        addressLines: form.addressLines
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
        postcode: form.postcode,
        schedule,
        ages,
        price: { label: form.priceLabel || "Not stated", isFree: form.isFree },
        tags: form.tags,
        ...(form.phone || form.email
          ? {
              contact: {
                ...(form.phone ? { phone: form.phone } : {}),
                ...(form.email ? { email: form.email } : {}),
              },
            }
          : {}),
        ...(form.bookingUrl.trim()
          ? { bookingUrl: form.bookingUrl.trim() }
          : {}),
        sourceId: form.sourceId,
        ...(form.sourceId === "manual" && form.sourceUrl.trim()
          ? { sourceUrl: form.sourceUrl.trim() }
          : {}),
      });

      setNotice(
        `saved ${result.data.id} — ${result.data.status === "published" ? "live on the map" : "queued for review"}`,
      );
      setForm(EMPTY);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "save failed");
    } finally {
      setBusy(false);
    }
  };

  if (user === undefined) return <p className="p-8 text-sm text-stone-500">Checking sign-in…</p>;

  if (!user) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6">
        <form onSubmit={handleSignIn} className="w-full max-w-sm space-y-3 rounded-2xl border border-stone-200 bg-white p-6">
          <h1 className="text-lg font-semibold text-stone-900">Admin sign-in</h1>
          <label className="block text-xs font-medium text-stone-600">
            Email
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" required />
          </label>
          <label className="block text-xs font-medium text-stone-600">
            Password
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" required />
          </label>
          {error ? <p className="text-xs text-red-600">{error}</p> : null}
          <button type="submit" className="w-full rounded-lg bg-stone-900 px-3 py-2 text-sm font-semibold text-white">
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
        <button type="button" onClick={() => void signOut(auth)} className="ml-2 underline">
          Sign out
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <AdminHeader
        view="new"
        title="New record"
        email={user.email ?? ""}
        onSignOut={() => void signOut(auth)}
      />

      {error ? <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p> : null}
      {notice ? <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{notice}</p> : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <form onSubmit={save} className="space-y-4 rounded-xl border border-stone-200 bg-white p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-medium text-stone-600 sm:col-span-2">
              Title
              <input value={form.title} onChange={(event) => set("title", event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" required />
            </label>
            <label className="block text-xs font-medium text-stone-600 sm:col-span-2">
              Description
              <textarea value={form.description} onChange={(event) => set("description", event.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" />
            </label>
            <AddressSearchField
              className="sm:col-span-2"
              onSelect={(location) =>
                setForm((current) => ({
                  ...current,
                  venueName: location.venueName || current.venueName,
                  addressLines:
                    location.addressLines.length > 0
                      ? location.addressLines.join("\n")
                      : current.addressLines,
                  postcode: location.postcode || current.postcode,
                }))
              }
            />
            <label className="block text-xs font-medium text-stone-600">
              Venue
              <input value={form.venueName} onChange={(event) => set("venueName", event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" required />
            </label>
            <label className="block text-xs font-medium text-stone-600">
              Postcode
              <input value={form.postcode} onChange={(event) => set("postcode", event.target.value)} placeholder="B67 6LP" className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" required />
            </label>
            <label className="block text-xs font-medium text-stone-600 sm:col-span-2">
              Address lines <span className="font-normal text-stone-400">(one per line)</span>
              <textarea value={form.addressLines} onChange={(event) => set("addressLines", event.target.value)} rows={2} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" />
            </label>
          </div>

          <fieldset className="rounded-lg border border-stone-200 p-3">
            <legend className="px-1 text-xs font-medium text-stone-600">When</legend>
            <div className="flex flex-wrap gap-3 text-xs text-stone-700">
              {(["recurring", "oneoff", "monthly", "none"] as const).map((mode) => (
                <label key={mode} className="flex items-center gap-1.5">
                  <input type="radio" checked={form.mode === mode} onChange={() => set("mode", mode)} />
                  {mode === "recurring" ? "Weekly" : mode === "oneoff" ? "One-off date" : mode === "monthly" ? "Monthly" : "No fixed time"}
                </label>
              ))}
            </div>

            {form.mode === "recurring" ? (
              <div className="mt-3 space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAY_CODES.map((day) => {
                    const active = form.days.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() =>
                          set("days", active ? form.days.filter((value) => value !== day) : [...form.days, day])
                        }
                        className={`rounded-full border px-2.5 py-1 text-xs ${active ? "border-teal-700 bg-teal-700 text-white" : "border-stone-200 text-stone-700"}`}
                      >
                        {DAY_LABELS[day]}
                      </button>
                    );
                  })}
                </div>
                <label className="flex items-center gap-2 text-xs text-stone-600">
                  <input type="checkbox" checked={form.termTimeOnly} onChange={(event) => set("termTimeOnly", event.target.checked)} />
                  Term time only
                </label>
              </div>
            ) : null}

            {form.mode === "oneoff" ? (
              <label className="mt-3 block text-xs font-medium text-stone-600">
                Date
                <input type="date" value={form.date} onChange={(event) => set("date", event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" />
              </label>
            ) : null}

            {form.mode === "monthly" ? (
              <div className="mt-3 space-y-2">
                <div className="flex flex-wrap gap-3 text-xs text-stone-700">
                  <label className="flex items-center gap-1.5">
                    <input type="radio" checked={form.monthlyKind === "nth"} onChange={() => set("monthlyKind", "nth")} />
                    Nth weekday
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input type="radio" checked={form.monthlyKind === "day"} onChange={() => set("monthlyKind", "day")} />
                    Day of month
                  </label>
                </div>

                {form.monthlyKind === "nth" ? (
                  <div className="flex items-center gap-2 text-xs text-stone-700">
                    <select value={form.nth} onChange={(event) => set("nth", event.target.value)} className="rounded-lg border border-stone-200 px-2 py-1.5 text-sm">
                      {["1st", "2nd", "3rd", "4th", "5th"].map((label, index) => (
                        <option key={label} value={String(index + 1)}>{label}</option>
                      ))}
                    </select>
                    <select value={form.monthlyWeekday} onChange={(event) => set("monthlyWeekday", event.target.value)} className="rounded-lg border border-stone-200 px-2 py-1.5 text-sm">
                      {WEEKDAY_CODES.map((day) => (
                        <option key={day} value={day}>{DAY_LABELS[day]}</option>
                      ))}
                    </select>
                    <span>of the month</span>
                  </div>
                ) : (
                  <label className="flex items-center gap-2 text-xs text-stone-700">
                    Day
                    <input type="number" min={1} max={31} value={form.monthlyDay} onChange={(event) => set("monthlyDay", event.target.value)} className="w-20 rounded-lg border border-stone-200 px-2 py-1.5 text-sm" />
                    of the month
                  </label>
                )}

                <label className="flex items-center gap-2 text-xs text-stone-600">
                  <input type="checkbox" checked={form.termTimeOnly} onChange={(event) => set("termTimeOnly", event.target.checked)} />
                  Term time only
                </label>
              </div>
            ) : null}

            {form.mode !== "none" ? (
              <div className="mt-3 flex gap-3">
                <label className="block text-xs font-medium text-stone-600">
                  Start
                  <input type="time" value={form.start} onChange={(event) => set("start", event.target.value)} className="mt-1 rounded-lg border border-stone-200 px-3 py-2 text-sm" />
                </label>
                <label
                  className="block text-xs font-medium text-stone-600"
                  title="Leave blank when the source gives no end time"
                >
                  End (optional)
                  <input type="time" value={form.end} onChange={(event) => set("end", event.target.value)} className="mt-1 rounded-lg border border-stone-200 px-3 py-2 text-sm" />
                </label>
              </div>
            ) : null}
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-medium text-stone-600">
              Age from (months)
              <input type="number" min={0} max={300} value={form.minMonths} onChange={(event) => set("minMonths", event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" />
            </label>
            <label className="block text-xs font-medium text-stone-600">
              Age to (months)
              <input type="number" min={0} max={300} value={form.maxMonths} onChange={(event) => set("maxMonths", event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" />
            </label>
            <label className="block text-xs font-medium text-stone-600">
              Price
              <input value={form.priceLabel} onChange={(event) => set("priceLabel", event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" />
            </label>
            <label className="flex items-end gap-2 pb-2 text-xs font-medium text-stone-600">
              <input type="checkbox" checked={form.isFree} onChange={(event) => set("isFree", event.target.checked)} />
              Free
            </label>
            <label className="block text-xs font-medium text-stone-600">
              Phone
              <input value={form.phone} onChange={(event) => set("phone", event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" />
            </label>
            <label className="block text-xs font-medium text-stone-600">
              Email
              <input type="email" value={form.email} onChange={(event) => set("email", event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" />
            </label>
            <label className="block text-xs font-medium text-stone-600">
              Booking link <span className="font-normal text-stone-400">(optional)</span>
              <input value={form.bookingUrl} onChange={(event) => set("bookingUrl", event.target.value)} placeholder="https://… or e.g. Pay on arrival" className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" />
            </label>
            <label className="block text-xs font-medium text-stone-600 sm:col-span-2">
              Source
              <select
                value={form.sourceId}
                onChange={(event) => set("sourceId", event.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm"
              >
                <option value="manual">Manual entry</option>
                {sources.map((source) => (
                  <option key={source.id} value={source.id}>
                    {source.name}
                  </option>
                ))}
              </select>
            </label>
            {form.sourceId === "manual" ? (
              <label className="block text-xs font-medium text-stone-600 sm:col-span-2">
                Source link
                <input type="url" value={form.sourceUrl} onChange={(event) => set("sourceUrl", event.target.value)} className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm" required />
              </label>
            ) : null}
          </div>

          <fieldset>
            <legend className="text-xs font-medium text-stone-600">Tags</legend>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {Object.keys(TAGS).map((tag) => {
                const active = form.tags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => set("tags", active ? form.tags.filter((value) => value !== tag) : [...form.tags, tag])}
                    className={`rounded-full border px-2.5 py-1 text-xs ${active ? "border-teal-700 bg-teal-700 text-white" : "border-stone-200 text-stone-700"}`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="flex-1 rounded-lg bg-stone-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {form.submissionId ? "Publish suggested group" : "Save record"}
            </button>
            <button type="button" onClick={() => setForm(EMPTY)} className="rounded-lg border border-stone-200 px-3 py-2 text-sm text-stone-600">
              Clear
            </button>
          </div>
          <p className="text-[11px] text-stone-500">
            Saves through the same publication gate as the pipeline: a placeable
            record with a time goes live; anything incomplete falls into review.
          </p>
        </form>

        <section>
          <h2 className="mb-2 text-xs font-semibold tracking-wide text-stone-500 uppercase">
            Suggestions ({submissions.length})
          </h2>
          <ul className="space-y-2">
            {submissions.map((submission) => (
              <li key={submission.id} className="rounded-xl border border-stone-200 bg-white p-3">
                <p className="text-sm font-semibold text-stone-900">{submission.title}</p>
                <p className="mt-1 text-xs text-stone-600">{submission.datesTimes}</p>
                {submission.webLink ? (
                  <a href={submission.webLink} target="_blank" rel="noreferrer" className="mt-1 block truncate text-xs text-stone-500 underline">
                    {submission.webLink}
                  </a>
                ) : null}
                <div className="mt-2 flex gap-2 text-xs">
                  <button type="button" onClick={() => loadSubmission(submission)} className="rounded-lg bg-teal-700 px-2 py-1 font-semibold text-white">
                    Use
                  </button>
                  <button type="button" onClick={() => void dismiss(submission)} className="rounded-lg border border-stone-200 px-2 py-1 text-stone-600">
                    Dismiss
                  </button>
                </div>
              </li>
            ))}
            {submissions.length === 0 ? (
              <li className="rounded-xl border border-stone-200 bg-white p-3 text-xs text-stone-500">
                No suggestions waiting.
              </li>
            ) : null}
          </ul>
        </section>
      </div>
    </div>
  );
}

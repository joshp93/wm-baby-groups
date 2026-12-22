"use client";

import Link from "next/link";
import { getApp } from "firebase/app";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { useEffect, useState } from "react";
import { AdminHeader } from "@/components/admin-header";
import {
  formatDuration,
  formatUsd,
  groupRunsByDate,
  runLogsUrl,
  type AdminRunSummary,
  type RunsPageResponse,
} from "@/lib/runs-format";
import { auth, functions } from "../firebase";

type RunSort =
  | "date_desc"
  | "date_asc"
  | "source_asc"
  | "source_desc"
  | "cost_desc"
  | "cost_asc"
  | "duration_desc"
  | "duration_asc"
  | "published_desc"
  | "published_asc";

const SORT_OPTIONS: Array<{ value: RunSort; label: string }> = [
  { value: "date_desc", label: "Date — newest first" },
  { value: "date_asc", label: "Date — oldest first" },
  { value: "source_asc", label: "Source A–Z (within date)" },
  { value: "source_desc", label: "Source Z–A (within date)" },
  { value: "cost_desc", label: "Cost — high to low (within date)" },
  { value: "cost_asc", label: "Cost — low to high (within date)" },
  { value: "duration_desc", label: "Duration — longest first (within date)" },
  { value: "duration_asc", label: "Duration — shortest first (within date)" },
  { value: "published_desc", label: "Published — most first (within date)" },
  { value: "published_asc", label: "Published — fewest first (within date)" },
];

const callWhoami = httpsCallable<unknown, { email: string | null; admin: boolean }>(
  functions,
  "whoami",
);
const callListRuns = httpsCallable<
  { page: number; pageSize: number; query: string; sort: RunSort },
  RunsPageResponse
>(functions, "listRuns");

/**
 * Formats the time of day for a run; the date is shown in the group heading.
 *
 * @param generatedAt ISO timestamp.
 * @returns Local time, e.g. `19:29:03`.
 */
function runTime(generatedAt: string): string {
  const date = new Date(generatedAt);
  if (Number.isNaN(date.getTime())) return generatedAt;
  return date.toLocaleTimeString("en-GB");
}

/**
 * Runs admin page: all recorded runs, spend totals, search, sorting and
 * pagination.
 *
 * @returns The runs page.
 */
export default function RunsPage() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [isAdmin, setIsAdmin] = useState(false);
  const [data, setData] = useState<RunsPageResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<RunSort>("date_desc");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(queryInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  useEffect(() => {
    return onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setData(null);

      if (!nextUser) {
        setIsAdmin(false);
        return;
      }

      try {
        const who = await callWhoami();
        setIsAdmin(who.data.admin);
      } catch {
        setIsAdmin(false);
      }
    });
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;

    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      setError(null);
      try {
        const result = await callListRuns({
          page,
          pageSize: 30,
          query,
          sort,
        });
        if (cancelled) return;
        setData(result.data);
      } catch (caught) {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : "could not load runs");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAdmin, page, query, sort]);

  const handleSignIn = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch {
      setError("sign-in failed — check the email and password");
    }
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
          <p className="text-xs text-stone-500">Pipeline runs for West Midlands baby groups.</p>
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
        <button type="button" onClick={() => void signOut(auth)} className="ml-2 underline">
          Sign out
        </button>
      </div>
    );
  }

  const projectId = getApp().options.projectId;
  const allTime = data?.allTime;
  const groups = data ? groupRunsByDate(data.runs) : [];
  const startIndex =
    data && data.totalRuns > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const endIndex = data
    ? Math.min(data.totalRuns, data.page * data.pageSize)
    : 0;

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <AdminHeader
        view="runs"
        title="Runs"
        email={user.email ?? ""}
        onSignOut={() => void signOut(auth)}
      >
        {allTime ? (
          <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-semibold text-stone-600">
            {allTime.runCount.toLocaleString("en-GB")} runs
          </span>
        ) : null}
      </AdminHeader>

      {error ? (
        <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>
      ) : null}

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <section className="rounded-xl border border-stone-200 bg-white p-4">
          <h2 className="text-[11px] font-semibold tracking-wide text-stone-400 uppercase">
            All-time spend (est.)
          </h2>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-stone-900">
            {formatUsd(allTime?.costUsd)}
          </p>
          <p className="mt-1 text-xs text-stone-500">
            {allTime
              ? `${allTime.costedRunCount.toLocaleString("en-GB")} costed of ${allTime.runCount.toLocaleString("en-GB")} source runs · ${allTime.promptTokens.toLocaleString("en-GB")} prompt / ${allTime.completionTokens.toLocaleString("en-GB")} completion tokens`
              : "Loading…"}
          </p>
        </section>

        <section className="rounded-xl border border-stone-200 bg-white p-4">
          <h2 className="text-[11px] font-semibold tracking-wide text-stone-400 uppercase">
            Avg cost per source run
          </h2>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-stone-900">
            {formatUsd(allTime?.avgCostPerRun)}
          </p>
          <p className="mt-1 text-xs text-stone-500">
            {allTime
              ? `Across ${allTime.costedRunCount.toLocaleString("en-GB")} costed source runs`
              : "Loading…"}
          </p>
        </section>

        <section className="rounded-xl border border-stone-200 bg-white p-4">
          <h2 className="text-[11px] font-semibold tracking-wide text-stone-400 uppercase">
            Avg cost per all-runs invocation
          </h2>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-stone-900">
            {formatUsd(allTime?.avgCostPerInvocation)}
          </p>
          <p className="mt-1 text-xs text-stone-500">
            {allTime
              ? `Across ${allTime.costedInvocations.toLocaleString("en-GB")} costed invocations (${allTime.invocations.toLocaleString("en-GB")} total)`
              : "Loading…"}
          </p>
        </section>
      </div>

      <div className="rounded-xl border border-stone-200 bg-white">
        <div className="flex flex-wrap items-center gap-2 border-b border-stone-200 p-3">
          <input
            value={queryInput}
            onChange={(event) => setQueryInput(event.target.value)}
            placeholder="Filter by source, run id, execution or date…"
            aria-label="Filter runs"
            className="min-w-56 flex-1 rounded-lg border border-stone-200 px-3 py-1.5 text-xs"
          />
          <label className="flex items-center gap-2 text-xs text-stone-600">
            Order
            <select
              value={sort}
              onChange={(event) => {
                setSort(event.target.value as RunSort);
                setPage(1);
              }}
              className="rounded-lg border border-stone-200 px-2 py-1.5 text-xs"
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-stone-50 text-stone-500">
              <tr>
                <th className="px-3 py-2 font-medium">Source</th>
                <th className="px-3 py-2 font-medium">Run</th>
                <th className="px-3 py-2 font-medium">Started</th>
                <th className="px-3 py-2 font-medium">Took</th>
                <th className="px-3 py-2 font-medium">Published</th>
                <th className="px-3 py-2 font-medium">Cost (est.)</th>
              </tr>
            </thead>
            {groups.map((group) => (
              <tbody key={group.dateKey} className="divide-y divide-stone-100">
                <tr className="bg-stone-50/70">
                  <th
                    colSpan={6}
                    className="px-3 py-1.5 text-left text-[11px] font-semibold text-stone-600"
                  >
                    {group.label}
                    <span className="ml-2 font-normal text-stone-400">
                      {group.runs.length} run{group.runs.length === 1 ? "" : "s"} ·{" "}
                      {formatUsd(group.costUsd)}
                    </span>
                  </th>
                </tr>
                {group.runs.map((run: AdminRunSummary) => {
                  const logsUrl = runLogsUrl(run, projectId);
                  const published = run.counts?.published;
                  return (
                    <tr key={run.runId}>
                      <td className="px-3 py-2 text-stone-800">
                        {logsUrl ? (
                          <a
                            href={logsUrl}
                            target="_blank"
                            rel="noreferrer"
                            title="Open this run's logs in Cloud Console"
                            className="font-medium text-teal-700 hover:underline"
                          >
                            {run.sourceId}
                          </a>
                        ) : (
                          run.sourceId
                        )}
                        {run.sourceName ? (
                          <p className="text-[11px] text-stone-400">{run.sourceName}</p>
                        ) : null}
                      </td>
                      <td
                        className="max-w-44 truncate px-3 py-2 font-mono text-[11px] text-stone-500"
                        title={run.runId}
                      >
                        {run.execution ?? run.runId}
                      </td>
                      <td className="px-3 py-2 tabular-nums text-stone-500">
                        {runTime(run.generatedAt)}
                      </td>
                      <td className="px-3 py-2 text-stone-800">
                        {formatDuration(run.durationMs)}
                      </td>
                      <td className="px-3 py-2 text-stone-800">
                        {typeof published === "number" ? (
                          <Link
                            href={`/admin?sourceId=${encodeURIComponent(run.sourceId)}`}
                            title={`View ${run.sourceId} listings`}
                            className="font-medium text-teal-700 hover:underline"
                          >
                            {published}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td
                        className="px-3 py-2 text-stone-800"
                        title={
                          run.usage
                            ? `${run.usage.promptTokens ?? 0} prompt / ${run.usage.completionTokens ?? 0} completion tokens`
                            : undefined
                        }
                      >
                        {formatUsd(run.costUsd)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            ))}
            {data && data.runs.length === 0 ? (
              <tbody>
                <tr>
                  <td className="px-3 py-4 text-stone-500" colSpan={6}>
                    {data.totalRuns === 0 && query
                      ? "No runs match this filter."
                      : "No runs recorded yet."}
                  </td>
                </tr>
              </tbody>
            ) : null}
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-200 px-3 py-2 text-xs text-stone-600">
          <span>
            {data
              ? data.totalRuns > 0
                ? `Showing ${startIndex}–${endIndex} of ${data.totalRuns.toLocaleString("en-GB")} matching runs · ${formatUsd(data.filteredCostUsd)} (est.)`
                : "0 matching runs"
              : loading
                ? "Loading runs…"
                : ""}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage(Math.max(1, (data?.page ?? 1) - 1))}
              disabled={loading || !data || data.page <= 1}
              className="rounded-lg border border-stone-200 px-2.5 py-1 font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
            >
              Previous
            </button>
            <span className="tabular-nums">
              Page {data?.page ?? 1} of {data?.totalPages ?? 1}
            </span>
            <button
              type="button"
              onClick={() => setPage((data?.page ?? 1) + 1)}
              disabled={loading || !data || data.page >= data.totalPages}
              className="rounded-lg border border-stone-200 px-2.5 py-1 font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

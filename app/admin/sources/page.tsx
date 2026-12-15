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
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminHeader } from "@/components/admin-header";
import { BOROUGHS } from "@/lib/schema";
import { auth, functions } from "../firebase";

interface Source {
  id: string;
  name: string;
  url: string;
  description?: string;
  enabled: boolean;
  borough?: string;
  extractor?: string;
}

interface RunSummary {
  runId: string;
  sourceId: string;
  generatedAt: string;
  counts?: { seen?: number; published?: number; needsReview?: number };
  usage?: { promptTokens?: number; completionTokens?: number };
  costUsd?: number;
  durationMs?: number;
}

interface RunTotals {
  runCount: number;
  hasCost: boolean;
  costUsd: number;
  promptTokens: number;
  completionTokens: number;
}

/**
 * Totals estimated cost and token usage across the listed runs.
 *
 * @param runs Runs shown in the recent runs table.
 * @returns Combined cost and token counts.
 */
function summariseRuns(runs: RunSummary[]): RunTotals {
  return runs.reduce<RunTotals>(
    (totals, run) => ({
      runCount: totals.runCount + 1,
      hasCost: totals.hasCost || typeof run.costUsd === "number",
      costUsd: totals.costUsd + (run.costUsd ?? 0),
      promptTokens: totals.promptTokens + (run.usage?.promptTokens ?? 0),
      completionTokens:
        totals.completionTokens + (run.usage?.completionTokens ?? 0),
    }),
    {
      runCount: 0,
      hasCost: false,
      costUsd: 0,
      promptTokens: 0,
      completionTokens: 0,
    },
  );
}

/**
 * Builds the Cloud Console link for an execution.
 *
 * The trigger callable receives either the short execution name or the full
 * resource path, depending on the API response shape.
 *
 * @param execution Short name or full resource path.
 * @returns Console URL, or null when the name is empty.
 */
function executionConsoleUrl(execution: string | undefined): string | null {
  if (!execution) return null;

  const full =
    /^projects\/([^/]+)\/locations\/([^/]+)\/jobs\/[^/]+\/executions\/([^/]+)$/.exec(
      execution,
    );
  const project = full?.[1] ?? getApp().options.projectId;
  const region = full?.[2] ?? "europe-west2";
  const name = full?.[3] ?? execution.split("/").pop();
  if (!project || !name) return null;

  return `https://console.cloud.google.com/run/jobs/executions/details/${region}/${name}?project=${project}`;
}

/**
 * Builds a Cloud Logging link for one source's lines in a recorded run.
 *
 * @param run Recorded source run.
 * @returns Logs Explorer URL, or null when no project is configured.
 */
function runConsoleUrl(run: RunSummary): string | null {
  const project = getApp().options.projectId;
  const started = new Date(run.generatedAt);
  if (!project || Number.isNaN(started.getTime())) return null;

  const duration = Math.max(0, run.durationMs ?? 0);
  const from = new Date(started.getTime() - 5_000).toISOString();
  const to = new Date(started.getTime() + duration + 60_000).toISOString();
  const query = [
    'resource.type="cloud_run_job"',
    'resource.labels.job_name="wm-baby-groups-pipeline"',
    `textPayload:"[${run.sourceId}]"`,
    `timestamp>="${from}"`,
    `timestamp<="${to}"`,
  ].join(" AND ");

  return `https://console.cloud.google.com/logs/query;query=${encodeURIComponent(query)};storageScope=project?project=${encodeURIComponent(project)}`;
}

/**
 * Formats a run duration for the table.
 *
 * @param ms Duration in milliseconds.
 * @returns e.g. `12.3s`, `1m 05s`, or an em dash when unknown.
 */
function formatDuration(ms?: number): string {
  if (typeof ms !== "number") return "—";
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;

  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

interface Draft {
  id?: string;
  name: string;
  url: string;
  description: string;
  borough: string;
  enabled: boolean;
}

const EMPTY: Draft = {
  name: "",
  url: "",
  description: "",
  borough: "",
  enabled: true,
};

const callWhoami = httpsCallable<unknown, { email: string | null; admin: boolean }>(
  functions,
  "whoami",
);
const callListSources = httpsCallable<unknown, { sources: Source[] }>(
  functions,
  "listSources",
);
const callSaveSource = httpsCallable<unknown, { id: string }>(functions, "saveSource");
const callRemoveSource = httpsCallable<unknown, { deleted: string }>(
  functions,
  "removeSource",
);
const callRecentRuns = httpsCallable<unknown, { runs: RunSummary[] }>(
  functions,
  "recentRuns",
);
const callTriggerRun = httpsCallable<
  { sourceId?: string },
  { execution: string; sourceId: string | null }
>(functions, "triggerRun");

/**
 * Sources admin: add, edit, enable, remove and run data sources.
 *
 * @returns The sources page.
 */
export default function SourcesPage() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [isAdmin, setIsAdmin] = useState(false);
  const [sources, setSources] = useState<Source[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeHref, setNoticeHref] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  const refresh = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const [list, recent] = await Promise.all([callListSources(), callRecentRuns()]);
      setSources(list.data.sources);
      setRuns(recent.data.runs);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "could not load sources");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    return onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setSources([]);
      setRuns([]);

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

  useEffect(() => {
    if (draft.id) {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [draft.id]);

  const handleSignIn = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch {
      setError("sign-in failed — check the email and password");
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    setNoticeHref(null);

    try {
      const result = await callSaveSource({
        ...(draft.id ? { id: draft.id } : {}),
        name: draft.name,
        url: draft.url,
        description: draft.description,
        enabled: draft.enabled,
        ...(draft.borough ? { borough: draft.borough } : {}),
      });
      setNotice(draft.id ? `saved ${draft.name}` : `added ${draft.name} (${result.data.id})`);
      setDraft(EMPTY);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "save failed");
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (source: Source) => {
    setBusy(true);
    setError(null);
    try {
      await callSaveSource({
        id: source.id,
        name: source.name,
        url: source.url,
        description: source.description ?? "",
        enabled: !source.enabled,
        ...(source.borough ? { borough: source.borough } : {}),
      });
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "could not update");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (source: Source) => {
    if (!window.confirm(`Remove ${source.name}? Its records stay until they expire.`)) {
      return;
    }

    setBusy(true);
    setError(null);
    setNoticeHref(null);
    try {
      await callRemoveSource({ id: source.id });
      setNotice(`removed ${source.name}`);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "could not remove");
    } finally {
      setBusy(false);
    }
  };

  const run = async (source?: Source) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    setNoticeHref(null);
    try {
      const result = await callTriggerRun(source ? { sourceId: source.id } : {});

      setNotice(`run started${source ? ` for ${source.name}` : ""} — open in console`);
      setNoticeHref(executionConsoleUrl(result.data.execution));
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "could not start the run");
    } finally {
      setBusy(false);
    }
  };

  const runTotals = summariseRuns(runs);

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
          <p className="text-xs text-stone-500">Data sources for West Midlands baby groups.</p>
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

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <AdminHeader
        view="sources"
        title="Data sources"
        email={user.email ?? ""}
        onSignOut={() => void signOut(auth)}
      >
        <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-semibold text-stone-600">
          {sources.filter((source) => source.enabled).length} enabled
        </span>
      </AdminHeader>

      {error ? (
        <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>
      ) : null}
      {notice ? (
        noticeHref ? (
          <a
            href={noticeHref}
            target="_blank"
            rel="noreferrer"
            className="mb-3 block rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 underline"
          >
            {notice}
          </a>
        ) : (
          <p className="mb-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {notice}
          </p>
        )
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold tracking-wide text-stone-500 uppercase">
              Sources
            </h2>
            <button
              type="button"
              onClick={() => void run()}
              disabled={busy}
              className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              Run all sources
            </button>
          </div>

          <ul className="divide-y divide-stone-200 overflow-hidden rounded-xl border border-stone-200 bg-white">
            {sources.map((source) => (
              <li key={source.id} className="p-3">
                <div className="flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-semibold text-stone-900">
                        {source.name}
                      </p>
                      {source.enabled ? null : (
                        <span className="rounded-full bg-stone-100 px-1.5 py-0.5 text-[10px] font-semibold text-stone-500">
                          off
                        </span>
                      )}
                      {source.borough ? (
                        <span className="rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800">
                          {source.borough}
                        </span>
                      ) : null}
                    </div>
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noreferrer"
                      className="block truncate text-xs text-stone-500 underline"
                    >
                      {source.url}
                    </a>
                    {source.description ? (
                      <p className="mt-1 text-xs text-stone-600">{source.description}</p>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => void toggle(source)}
                      className="rounded-lg border border-stone-200 px-2 py-1 font-medium text-stone-700 hover:bg-stone-50"
                    >
                      {source.enabled ? "Disable" : "Enable"}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          id: source.id,
                          name: source.name,
                          url: source.url,
                          description: source.description ?? "",
                          borough: source.borough ?? "",
                          enabled: source.enabled,
                        })
                      }
                      className="rounded-lg border border-stone-200 px-2 py-1 font-medium text-stone-700 hover:bg-stone-50"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void run(source)}
                      className="rounded-lg border border-stone-200 px-2 py-1 font-medium text-stone-700 hover:bg-stone-50"
                    >
                      Run
                    </button>
                    <button
                      type="button"
                      onClick={() => void remove(source)}
                      className="rounded-lg border border-red-200 px-2 py-1 font-medium text-red-700 hover:bg-red-50"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              </li>
            ))}
            {sources.length === 0 && !busy ? (
              <li className="p-4 text-xs text-stone-500">No sources yet.</li>
            ) : null}
          </ul>

          <h2 className="mt-6 mb-2 text-xs font-semibold tracking-wide text-stone-500 uppercase">
            Recent runs
          </h2>
          <div className="overflow-hidden rounded-xl border border-stone-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-stone-50 text-stone-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Source</th>
                  <th className="px-3 py-2 font-medium">Started</th>
                  <th className="px-3 py-2 font-medium">Took</th>
                  <th className="px-3 py-2 font-medium">Published</th>
                  <th className="px-3 py-2 font-medium">Cost (est.)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {runs.map((item) => {
                  const consoleUrl = runConsoleUrl(item);
                  const published = item.counts?.published;
                  return (
                    <tr key={item.runId}>
                      <td className="px-3 py-2 text-stone-800">
                        {consoleUrl ? (
                          <a
                            href={consoleUrl}
                            target="_blank"
                            rel="noreferrer"
                            title="Open this run's logs in Cloud Console"
                            className="font-medium text-teal-700 hover:underline"
                          >
                            {item.sourceId}
                          </a>
                        ) : (
                          item.sourceId
                        )}
                      </td>
                      <td className="px-3 py-2 text-stone-500">
                        {new Date(item.generatedAt).toLocaleString("en-GB")}
                      </td>
                      <td className="px-3 py-2 text-stone-800">
                        {formatDuration(item.durationMs)}
                      </td>
                      <td className="px-3 py-2 text-stone-800">
                        {typeof published === "number" ? (
                          <Link
                            href={`/admin?sourceId=${encodeURIComponent(item.sourceId)}`}
                            title={`View ${item.sourceId} listings`}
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
                          item.usage
                            ? `${item.usage.promptTokens ?? 0} prompt / ${item.usage.completionTokens ?? 0} completion tokens`
                            : undefined
                        }
                      >
                        {typeof item.costUsd === "number"
                          ? `$${item.costUsd.toFixed(4)}`
                          : "—"}
                      </td>
                    </tr>
                  );
                })}
                {runs.length === 0 ? (
                  <tr>
                    <td className="px-3 py-2 text-stone-500" colSpan={5}>
                      No runs recorded yet.
                    </td>
                  </tr>
                ) : null}
              </tbody>
              {runs.length > 0 ? (
                <tfoot className="bg-stone-50 font-medium text-stone-700">
                  <tr>
                    <td className="px-3 py-2" colSpan={4}>
                      Total (last {runTotals.runCount} runs, est.)
                      <span className="ml-2 font-normal text-stone-500">
                        {runTotals.promptTokens.toLocaleString("en-GB")} prompt
                        / {runTotals.completionTokens.toLocaleString("en-GB")}{" "}
                        completion tokens
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      {runTotals.hasCost
                        ? `$${runTotals.costUsd.toFixed(4)}`
                        : "—"}
                    </td>
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </section>

        <section>
          <h2 className="mb-2 text-xs font-semibold tracking-wide text-stone-500 uppercase">
            {draft.id ? "Edit source" : "Add a source"}
          </h2>
          <form
            ref={formRef}
            onSubmit={handleSave}
            className="space-y-3 rounded-xl border border-stone-200 bg-white p-4"
          >
            <label className="block text-xs font-medium text-stone-600">
              Name
              <input
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                required
              />
            </label>
            <label className="block text-xs font-medium text-stone-600">
              Web link
              <input
                type="url"
                value={draft.url}
                onChange={(event) => setDraft({ ...draft, url: event.target.value })}
                placeholder="https://example.org/groups"
                className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
                required
              />
            </label>
            <label className="block text-xs font-medium text-stone-600">
              Description
              <textarea
                value={draft.description}
                onChange={(event) =>
                  setDraft({ ...draft, description: event.target.value })
                }
                rows={4}
                placeholder="What the site holds, and how to read it. E.g. click each item to open the details."
                className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-stone-600">
              Borough
              <select
                value={draft.borough}
                onChange={(event) => setDraft({ ...draft, borough: event.target.value })}
                className="mt-1 w-full rounded-lg border border-stone-200 px-3 py-2 text-sm"
              >
                <option value="">Not set</option>
                {BOROUGHS.map((borough) => (
                  <option key={borough} value={borough}>
                    {borough}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs font-medium text-stone-600">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })}
              />
              Enabled
            </label>

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 rounded-lg bg-stone-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
              >
                {draft.id ? "Save changes" : "Add source"}
              </button>
              {draft.id ? (
                <button
                  type="button"
                  onClick={() => setDraft(EMPTY)}
                  className="rounded-lg border border-stone-200 px-3 py-2 text-sm text-stone-600"
                >
                  Cancel
                </button>
              ) : null}
            </div>

            <p className="text-[11px] leading-relaxed text-stone-500">
              New sources are read by the browser agent: it opens the link and uses
              the description as its instructions. The nightly job picks them up
              automatically.
            </p>
          </form>
        </section>
      </div>
    </div>
  );
}

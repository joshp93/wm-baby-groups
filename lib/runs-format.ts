export interface AdminRunSummary {
  runId: string;
  sourceId: string;
  sourceName?: string;
  generatedAt: string;
  execution?: string;
  counts?: {
    seen?: number;
    published?: number;
    needsReview?: number;
    flagged?: number;
    rejected?: number;
  };
  usage?: { promptTokens?: number; completionTokens?: number };
  costUsd?: number;
  durationMs?: number;
}

export interface RunAllTimeTotals {
  runCount: number;
  costedRunCount: number;
  costUsd: number;
  promptTokens: number;
  completionTokens: number;
  invocations: number;
  costedInvocations: number;
  avgCostPerRun: number | null;
  avgCostPerInvocation: number | null;
}

export interface RunsPageResponse {
  runs: AdminRunSummary[];
  page: number;
  pageSize: number;
  totalRuns: number;
  totalPages: number;
  filteredCostUsd: number;
  allTime: RunAllTimeTotals;
}

export interface RunDateGroup {
  dateKey: string;
  label: string;
  runs: AdminRunSummary[];
  costUsd: number;
}

/**
 * Formats a run duration for the runs table.
 *
 * @param ms Duration in milliseconds.
 * @returns e.g. `12.3s`, `1m 05s`, or an em dash when unknown.
 */
export function formatDuration(ms?: number): string {
  if (typeof ms !== "number") return "—";
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;

  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

/**
 * Formats an estimated cost in US dollars.
 *
 * @param value Cost in USD, or null/undefined when unavailable.
 * @returns Currency text with four decimals, or an em dash.
 */
export function formatUsd(value?: number | null): string {
  return typeof value === "number" ? `$${value.toFixed(4)}` : "—";
}

/**
 * Builds a Cloud Logging link for one source's lines in a recorded run.
 *
 * @param run Recorded source run.
 * @param projectId Firebase project id.
 * @returns Logs Explorer URL, or null when no project or timestamp is usable.
 */
export function runLogsUrl(
  run: AdminRunSummary,
  projectId: string | undefined,
): string | null {
  const started = new Date(run.generatedAt);
  if (!projectId || Number.isNaN(started.getTime())) return null;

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

  return `https://console.cloud.google.com/logs/query;query=${encodeURIComponent(query)};storageScope=project?project=${encodeURIComponent(projectId)}`;
}

/**
 * Groups runs by local calendar date, keeping the incoming order.
 *
 * @param runs Runs already ordered with same-date runs adjacent.
 * @returns Date groups with a readable date heading and daily cost.
 */
export function groupRunsByDate(runs: AdminRunSummary[]): RunDateGroup[] {
  const groups: RunDateGroup[] = [];

  for (const run of runs) {
    const date = new Date(run.generatedAt);
    const dateKey = Number.isNaN(date.getTime())
      ? "unknown"
      : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const label = Number.isNaN(date.getTime())
      ? "Unknown date"
      : date.toLocaleDateString("en-GB", {
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        });

    const last = groups[groups.length - 1];
    if (last && last.dateKey === dateKey) {
      last.runs.push(run);
      last.costUsd += typeof run.costUsd === "number" ? run.costUsd : 0;
    } else {
      groups.push({
        dateKey,
        label,
        runs: [run],
        costUsd: typeof run.costUsd === "number" ? run.costUsd : 0,
      });
    }
  }

  return groups;
}

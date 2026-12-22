import { spawn } from "node:child_process";
import { join } from "node:path";
import { EXIT_PERMANENT } from "./errors";

/** Sources run at once. Chromium is the constraint, not the model. */
const DEFAULT_CONCURRENCY = 5;
const MAX_CONCURRENCY = 10;
const MAX_ALERT_DETAILS_CHARS = 950;

/**
 * Path to the tsx CLI, so sources run without depending on the shell.
 *
 * @returns Absolute path to the local tsx entry point.
 */
function tsxCli(): string {
  return join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
}

/**
 * Reads the source list the entrypoint resolved.
 *
 * @returns Source ids, in order.
 */
function sourceIds(): string[] {
  return (process.env.WM_SOURCES ?? "")
    .split(/\s+/)
    .map((id) => id.trim())
    .filter(Boolean);
}

/**
 * Reads the requested concurrency, clamped to a sane range.
 *
 * @returns How many sources to run at once.
 */
function concurrency(): number {
  const value = Number(process.env.WM_CONCURRENCY ?? DEFAULT_CONCURRENCY);
  if (!Number.isFinite(value)) return DEFAULT_CONCURRENCY;
  return Math.min(MAX_CONCURRENCY, Math.max(1, Math.round(value)));
}

/**
 * Collapses a reason onto one line for a structured alert log entry.
 *
 * @param value Raw reason text.
 * @param maxLength Longest kept prefix.
 * @returns Single-line text safe for the alert metric's label extractors.
 */
function cleanText(value: string, maxLength: number): string {
  return value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

/**
 * Copies a child stream to the log, one prefixed line at a time.
 *
 * @param stream Child stdout or stderr.
 * @param prefix Text to put before each line, e.g. the source id.
 * @param onLine Receives each unprefixed line.
 */
function pipePrefixed(
  stream: NodeJS.ReadableStream | null,
  prefix: string,
  onLine?: (line: string) => void,
): void {
  if (!stream) return;

  let buffer = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      console.log(`${prefix} ${line}`);
      onLine?.(line);
    }
  });
  stream.on("end", () => {
    if (buffer) {
      console.log(`${prefix} ${buffer}`);
      onLine?.(buffer);
    }
  });
}

type Outcome = "ok" | "permanent" | "transient";

interface SourceResult {
  id: string;
  outcome: Outcome;
  /** Error message for a failed source, or the anomaly wording. */
  reason?: string;
  /** Present when the source published markedly fewer records or none at all. */
  anomaly?: string;
}

/**
 * Runs one source in its own process.
 *
 * Exit codes: 0 succeeded, EXIT_PERMANENT deterministic failure that must not
 * be retried, anything else transient or unexpected and worth retrying.
 *
 * @param id Source id.
 * @param projectId Firebase project for the store.
 * @param store Store kind, normally `firestore`.
 * @returns How the source ended, with its printed error or anomaly reason.
 */
function runSource(
  id: string,
  projectId: string,
  store: string,
): Promise<SourceResult> {
  return new Promise((resolve) => {
    const started = Date.now();
    let errorLine = "";
    let anomalyLine = "";
    const child = spawn(
      process.execPath,
      [
        tsxCli(),
        "pipeline/run.ts",
        `--source=${id}`,
        `--store=${store}`,
        `--project=${projectId}`,
      ],
      { env: process.env, stdio: ["ignore", "pipe", "pipe"] },
    );

    const capture = (line: string) => {
      const trimmed = line.trim();
      const anomaly = /^anomaly:\s*(.+)$/i.exec(trimmed);
      if (anomaly) anomalyLine = anomaly[1].trim();
      const failure = /^failed:\s*(.+)$/i.exec(trimmed);
      if (failure) errorLine = failure[1].trim();
    };

    pipePrefixed(child.stdout, `[${id}]`, capture);
    pipePrefixed(child.stderr, `[${id}]`, capture);

    child.on("error", (error) => {
      console.error(`[${id}] failed to start: ${error.message}`);
      resolve({
        id,
        outcome: "transient",
        reason: `failed to start: ${error.message}`,
      });
    });
    child.on("exit", (code) => {
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      const outcome: Outcome =
        code === 0 ? "ok" : code === EXIT_PERMANENT ? "permanent" : "transient";
      const note =
        outcome === "ok" ? "done" : outcome === "permanent" ? "failed (permanent, not retried)" : `failed (transient, ${code})`;
      console.log(`[${id}] ${note} in ${seconds}s`);
      const reason =
        anomalyLine ||
        errorLine ||
        (outcome === "ok"
          ? undefined
          : outcome === "permanent"
            ? "exited with a permanent error and printed no message"
            : `exited with code ${code ?? "unknown"}`);
      resolve({
        id,
        outcome,
        ...(reason ? { reason } : {}),
        ...(anomalyLine ? { anomaly: anomalyLine } : {}),
      });
    });
  });
}

/**
 * Logs one structured summary line for every source failure or anomaly so the
 * Cloud Monitoring alert can include the run, sources and reasons in its email.
 *
 * @param results Outcomes for every source run.
 */
function logAlertSummary(results: SourceResult[]): void {
  const anomalies = results.filter((result) => result.anomaly);
  const failures = results.filter(
    (result) => result.outcome !== "ok" && !result.anomaly,
  );
  if (anomalies.length === 0 && failures.length === 0) return;

  const items = [
    ...anomalies.map((result) => `ANOMALY ${result.id}: ${result.anomaly}`),
    ...failures.map(
      (result) =>
        `${result.outcome === "transient" ? "FAILED (will retry)" : "FAILED (not retried)"} ${
          result.id
        }: ${result.reason ?? "unknown error"}`,
    ),
  ];

  let details = "";
  for (const item of items) {
    const piece = cleanText(item, 280);
    const next = details ? `${details} | ${piece}` : piece;
    if (next.length > MAX_ALERT_DETAILS_CHARS) {
      details = `${details} | ...`;
      break;
    }
    details = next;
  }

  const run = cleanText(
    process.env.CLOUD_RUN_EXECUTION ||
      process.env.CLOUD_RUN_JOB ||
      "manual",
    120,
  ).replace(/\s+/g, "_");
  const affected = [...new Set([...anomalies, ...failures].map((item) => item.id))];
  const sources = cleanText(affected.join(","), 900).replace(/\s+/g, "_");

  console.error(`WM_ALERT run=${run} sources=${sources} details=${details}`);
}

/**
 * Runs every source, at most `concurrency` at a time.
 *
 * A failure is collected rather than thrown so the remaining sources still run
 * and the job can publish what it has.
 */
async function main(): Promise<void> {
  const ids = sourceIds();
  if (ids.length === 0) {
    console.error("no sources to run");
    process.exitCode = 1;
    return;
  }

  const projectId =
    process.env.WM_PROJECT_ID ?? process.env.GOOGLE_CLOUD_PROJECT ?? "wm-baby-groups";
  const store = process.env.WM_STORE ?? "firestore";
  const limit = Math.min(concurrency(), ids.length);

  console.log(`run         ${ids.length} source(s), ${limit} at a time`);

  const queue = [...ids];
  const permanent: string[] = [];
  const transient: string[] = [];
  const results: SourceResult[] = [];

  const worker = async () => {
    for (;;) {
      const id = queue.shift();
      if (!id) return;
      const result = await runSource(id, projectId, store);
      results.push(result);
      if (result.outcome === "permanent") permanent.push(id);
      else if (result.outcome === "transient") transient.push(id);
    }
  };

  await Promise.all(Array.from({ length: limit }, worker));

  // Deterministic failures are reported but do not fail the task, so Cloud Run
  // does not re-run every other source; transient or unexpected ones do.
  if (permanent.length > 0) {
    console.error(`failed, not retried: ${permanent.join(" ")}`);
  }
  if (transient.length > 0) {
    console.error(`failed, will retry: ${transient.join(" ")}`);
    process.exitCode = 1;
  }

  logAlertSummary(results);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

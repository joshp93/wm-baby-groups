import { spawn } from "node:child_process";
import { join } from "node:path";
import { EXIT_PERMANENT } from "./errors";

/** Sources run at once. Chromium is the constraint, not the model. */
const DEFAULT_CONCURRENCY = 5;
const MAX_CONCURRENCY = 10;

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
 * Copies a child stream to the log, one prefixed line at a time.
 *
 * @param stream Child stdout or stderr.
 * @param prefix Text to put before each line, e.g. the source id.
 */
function pipePrefixed(
  stream: NodeJS.ReadableStream | null,
  prefix: string,
): void {
  if (!stream) return;

  let buffer = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) console.log(`${prefix} ${line}`);
  });
  stream.on("end", () => {
    if (buffer) console.log(`${prefix} ${buffer}`);
  });
}

type Outcome = "ok" | "permanent" | "transient";

/**
 * Runs one source in its own process.
 *
 * Exit codes: 0 succeeded, EXIT_PERMANENT deterministic failure that must not
 * be retried, anything else transient or unexpected and worth retrying.
 *
 * @param id Source id.
 * @param projectId Firebase project for the store.
 * @param store Store kind, normally `firestore`.
 * @returns How the source ended.
 */
function runSource(
  id: string,
  projectId: string,
  store: string,
): Promise<{ id: string; outcome: Outcome }> {
  return new Promise((resolve) => {
    const started = Date.now();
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

    pipePrefixed(child.stdout, `[${id}]`);
    pipePrefixed(child.stderr, `[${id}]`);

    child.on("error", (error) => {
      console.error(`[${id}] failed to start: ${error.message}`);
      resolve({ id, outcome: "transient" });
    });
    child.on("exit", (code) => {
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      const outcome: Outcome =
        code === 0 ? "ok" : code === EXIT_PERMANENT ? "permanent" : "transient";
      const note =
        outcome === "ok" ? "done" : outcome === "permanent" ? "failed (permanent, not retried)" : `failed (transient, ${code})`;
      console.log(`[${id}] ${note} in ${seconds}s`);
      resolve({ id, outcome });
    });
  });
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

  const worker = async () => {
    for (;;) {
      const id = queue.shift();
      if (!id) return;
      const { outcome } = await runSource(id, projectId, store);
      if (outcome === "permanent") permanent.push(id);
      else if (outcome === "transient") transient.push(id);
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
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

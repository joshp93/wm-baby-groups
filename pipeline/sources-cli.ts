import { DEFAULT_PROJECT_ID } from "./store";
import { loadSources, seedSources } from "./source-store";
import { loadEnvFile } from "./env";

/**
 * Prints the sources the nightly job should run.
 *
 * `--list-enabled` seeds an empty collection first, so a fresh project comes up
 * with the built-in registry without a separate migration step. Diagnostics go
 * to stderr, leaving stdout as the id list the entrypoint loops over.
 */
async function main(): Promise<void> {
  loadEnvFile();

  const projectId =
    process.env.WM_PROJECT_ID ??
    process.env.GOOGLE_CLOUD_PROJECT ??
    DEFAULT_PROJECT_ID;

  try {
    const seeded = await seedSources(projectId);
    if (seeded > 0) console.error(`seeded      ${seeded} source(s)`);
  } catch (error) {
    console.error(
      `seed        skipped: ${error instanceof Error ? error.message.slice(0, 80) : error}`,
    );
  }

  const sources = await loadSources(projectId);

  if (process.argv.includes("--list")) {
    for (const source of sources) {
      console.log(
        `${source.id.padEnd(34)} ${String(source.enabled).padEnd(6)} ${source.extractor.padEnd(24)} ${source.url}`,
      );
    }
    return;
  }

  const enabled = sources.filter((source) => source.enabled);
  if (enabled.length === 0) {
    console.error("no sources are enabled");
    process.exitCode = 1;
    return;
  }

  console.log(enabled.map((source) => source.id).join(" "));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

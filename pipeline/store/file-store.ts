import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type {
  RunDiff,
  Store,
  StoredListing,
  VerificationSummary,
} from "./types";

interface FileData {
  listings: Record<string, StoredListing>;
  runs: RunDiff[];
  verifications: VerificationSummary[];
}

/**
 * A JSON-backed store for local runs and tests.
 *
 * Same contract as Firestore so the pipeline never knows which one it is
 * talking to. Writes the whole file on each change, which is fine at this size.
 */
export class FileStore implements Store {
  private readonly data: FileData;

  constructor(private readonly path: string) {
    this.data = this.load();
  }

  /**
   * Reads the store from disk.
   *
   * @returns Store contents, or an empty store when the file is missing.
   */
  private load(): FileData {
    if (!existsSync(this.path)) {
      return { listings: {}, runs: [], verifications: [] };
    }
    try {
      const parsed = JSON.parse(readFileSync(this.path, "utf8")) as FileData;
      return {
        listings: parsed.listings ?? {},
        runs: parsed.runs ?? [],
        verifications: parsed.verifications ?? [],
      };
    } catch {
      return { listings: {}, runs: [], verifications: [] };
    }
  }

  /**
   * Writes the store back to disk.
   */
  private flush(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.data, null, 2));
  }

  async get(id: string): Promise<StoredListing | null> {
    return this.data.listings[id] ?? null;
  }

  async listBySource(sourceId: string): Promise<StoredListing[]> {
    return Object.values(this.data.listings).filter(
      (record) => record.sourceId === sourceId,
    );
  }

  async listAll(): Promise<StoredListing[]> {
    return Object.values(this.data.listings);
  }

  async put(record: StoredListing): Promise<void> {
    this.data.listings[record.id] = record;
    this.flush();
  }

  async saveRun(diff: RunDiff): Promise<void> {
    this.data.runs = [diff, ...this.data.runs].slice(0, 50);
    this.flush();
  }

  async listRuns(limit: number): Promise<RunDiff[]> {
    return this.data.runs.slice(0, limit);
  }

  async saveVerification(summary: VerificationSummary): Promise<void> {
    this.data.verifications = [summary, ...this.data.verifications].slice(0, 50);
    this.flush();
  }

  async listVerifications(limit: number): Promise<VerificationSummary[]> {
    return this.data.verifications.slice(0, limit);
  }
}



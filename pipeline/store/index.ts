import { FileStore } from "./file-store";
import { createFirestoreStore } from "./firestore-store";
import type { Store } from "./types";

export type StoreKind = "file" | "firestore";

export interface StoreConfig {
  kind: StoreKind;
  filePath: string;
  projectId: string;
}

export const DEFAULT_STORE_FILE = ".cache/store.json";
export const DEFAULT_PROJECT_ID = "demo-wm-baby-groups";

/**
 * Reads store configuration from CLI options and the environment.
 *
 * @param flags Parsed CLI flags.
 * @returns Resolved configuration.
 */
export function resolveStoreConfig(flags: {
  store?: string;
  storeFile?: string;
  project?: string;
}): StoreConfig {
  const kind =
    (flags.store as StoreKind | undefined) ??
    (process.env.WM_STORE as StoreKind | undefined) ??
    "file";

  return {
    kind: kind === "firestore" ? "firestore" : "file",
    filePath:
      flags.storeFile ?? process.env.WM_STORE_FILE ?? DEFAULT_STORE_FILE,
    projectId:
      flags.project ?? process.env.WM_PROJECT_ID ?? DEFAULT_PROJECT_ID,
  };
}

/**
 * Builds the store the pipeline should use.
 *
 * @param config Resolved configuration.
 * @returns A store implementation.
 */
export function createStore(config: StoreConfig): Store {
  return config.kind === "firestore"
    ? createFirestoreStore(config.projectId)
    : new FileStore(config.filePath);
}

export type { Store, StoredListing, RunDiff } from "./types";

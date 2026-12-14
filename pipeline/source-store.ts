import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { SOURCES, type SourceConfig } from "./sources";

/**
 * Reads the source registry from Firestore.
 *
 * Sources are data, not code: admins add and remove them in the app. The
 * built-in registry is only the seed and the offline fallback, so a local run
 * without credentials still works.
 *
 * @param projectId Firebase project id.
 * @returns Every source, enabled or not.
 */
export async function loadSources(projectId: string): Promise<SourceConfig[]> {
  try {
    const snapshot = await db(projectId).collection("sources").get();
    if (snapshot.empty) return Object.values(SOURCES);

    return snapshot.docs.map((document) =>
      toSourceConfig(document.id, document.data() as Partial<SourceConfig>),
    );
  } catch (error) {
    console.error(
      `sources    Firestore unavailable (${(error as Error).message.slice(0, 80)}), using built-in defaults`,
    );
    return Object.values(SOURCES);
  }
}

/**
 * Reads one source from Firestore, falling back to the seed.
 *
 * @param projectId Firebase project id.
 * @param id Source identifier.
 * @returns The source, or undefined when unknown.
 */
export async function loadSource(
  projectId: string,
  id: string,
): Promise<SourceConfig | undefined> {
  const sources = await loadSources(projectId);
  return sources.find((source) => source.id === id);
}

/**
 * Copies the built-in registry into an empty collection.
 *
 * @param projectId Firebase project id.
 * @returns How many sources were written.
 */
export async function seedSources(projectId: string): Promise<number> {
  const collection = db(projectId).collection("sources");
  const existing = await collection.limit(1).get();
  if (!existing.empty) return 0;

  const batch = db(projectId).batch();
  for (const source of Object.values(SOURCES)) {
    batch.set(collection.doc(source.id), {
      ...source,
      updatedAt: new Date().toISOString(),
      updatedBy: "seed",
    });
  }
  await batch.commit();

  return Object.keys(SOURCES).length;
}

/**
 * Merges a stored document with its built-in counterpart.
 *
 * The stored document wins for anything an admin can edit; internal routing
 * fields come from the seed when the document omits them.
 *
 * @param id Document id.
 * @param data Stored fields.
 * @returns A complete source config.
 */
function toSourceConfig(id: string, data: Partial<SourceConfig>): SourceConfig {
  const seed = SOURCES[id];
  const name = data.name?.trim() || seed?.name || id;
  const url = data.url?.trim() || seed?.url || "";

  return {
    id,
    name,
    url,
    description: data.description?.trim() ?? seed?.description ?? "",
    type: data.type ?? seed?.type ?? "directory",
    extractor: data.extractor ?? seed?.extractor ?? "browser-agent",
    ...(data.borough ?? seed?.borough
      ? { borough: data.borough ?? seed?.borough }
      : {}),
    ...(data.brief ?? seed?.brief ? { brief: data.brief ?? seed?.brief } : {}),
    enabled: data.enabled ?? seed?.enabled ?? true,
    ...(data.notes ?? seed?.notes ? { notes: data.notes ?? seed?.notes } : {}),
  };
}

/**
 * Returns a Firestore handle for the project.
 *
 * @param projectId Firebase project id.
 * @returns Firestore client.
 */
function db(projectId: string) {
  if (getApps().length === 0) initializeApp({ projectId });
  return getFirestore();
}

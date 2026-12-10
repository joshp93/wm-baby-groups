import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type {
  RunDiff,
  Store,
  StoredListing,
  VerificationSummary,
} from "./types";

/**
 * A Firestore-backed store.
 *
 * The Admin SDK bypasses security rules, so `firestore.rules` can deny all
 * client access. When `FIRESTORE_EMULATOR_HOST` is set the SDK talks to the
 * emulator without credentials.
 *
 * @param projectId Firebase project id.
 * @returns The store.
 */
export function createFirestoreStore(projectId: string): Store {
  if (getApps().length === 0) {
    initializeApp({ projectId });
  }

  const db = getFirestore();
  db.settings({ ignoreUndefinedProperties: true });

  const listings = db.collection("listings");
  const runs = db.collection("runs");
  const verifications = db.collection("verifyRuns");

  return {
    async get(id: string): Promise<StoredListing | null> {
      const document = await listings.doc(id).get();
      return document.exists ? (document.data() as StoredListing) : null;
    },

    async listBySource(sourceId: string): Promise<StoredListing[]> {
      const snapshot = await listings.where("sourceId", "==", sourceId).get();
      return snapshot.docs.map((document) => document.data() as StoredListing);
    },

    async listAll(): Promise<StoredListing[]> {
      const snapshot = await listings.get();
      return snapshot.docs.map((document) => document.data() as StoredListing);
    },

    async put(record: StoredListing): Promise<void> {
      await listings.doc(record.id).set(record);
    },

    async saveRun(diff: RunDiff): Promise<void> {
      await runs.doc(diff.runId).set(diff);
    },

    async listRuns(limit: number): Promise<RunDiff[]> {
      const snapshot = await runs.orderBy("generatedAt", "desc").limit(limit).get();
      return snapshot.docs.map((document) => document.data() as RunDiff);
    },

    async saveVerification(summary: VerificationSummary): Promise<void> {
      await verifications.doc(summary.runId).set(summary);
    },

    async listVerifications(limit: number): Promise<VerificationSummary[]> {
      const snapshot = await verifications
        .orderBy("generatedAt", "desc")
        .limit(limit)
        .get();
      return snapshot.docs.map(
        (document) => document.data() as VerificationSummary,
      );
    },
  };
}


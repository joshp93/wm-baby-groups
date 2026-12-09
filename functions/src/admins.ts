import { getFirestore } from "firebase-admin/firestore";

interface AdminCache {
  emails: string[];
  at: number;
}

let cache: AdminCache | null = null;

const TTL_MS = 60_000;

/**
 * Checks whether an email is on the admin allowlist.
 *
 * The list lives in `config/admins` as `{ emails: string[] }`, so it can be
 * changed without redeploying. Cached briefly to keep callables cheap.
 *
 * @param email Email from the caller's identity token.
 * @returns True when the caller may use the admin functions.
 */
export async function isAdminEmail(email: string | undefined): Promise<boolean> {
  if (!email) return false;

  const now = Date.now();
  if (cache && now - cache.at < TTL_MS) {
    return cache.emails.includes(email.toLowerCase());
  }

  const snapshot = await getFirestore().doc("config/admins").get();
  const emails = ((snapshot.data()?.emails ?? []) as string[]).map((value) =>
    value.toLowerCase(),
  );

  cache = { emails, at: now };
  return emails.includes(email.toLowerCase());
}

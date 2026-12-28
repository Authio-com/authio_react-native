// Sign-ins this device started and is waiting to hear back from.
//
// Google sign-in and email links leave the app and come back as a deep link
// carrying a one-time `code` and the `client_state_nonce` we sent out. A link
// is only accepted when we remember starting it, so nobody can sign a person
// into the wrong account by sending them a link. Kept in storage because the
// OS may close the app while the browser or mail app is open.

import { AuthioError, AuthioErrorCode } from "./errors";
import type { SessionStorage } from "./types";

export interface PendingSignIn {
  /** Null when the device has no secure random source; see `randomNonce`. */
  nonce: string | null;
  redirectUri: string;
  /** Set for OAuth: the key of the promise waiting in memory. */
  state?: string;
  expiresAt: number;
}

const KEY = "authio.pending";
/** Links live 10 minutes on the server, and the code after them 90 seconds. */
const TTL_MS = 15 * 60 * 1000;
const MAX = 5;

export async function listPending(
  storage: SessionStorage,
): Promise<PendingSignIn[]> {
  try {
    const rows = JSON.parse((await storage.get(KEY)) ?? "[]") as PendingSignIn[];
    return rows.filter((p) => p.expiresAt > Date.now());
  } catch {
    return [];
  }
}

export async function addPending(
  storage: SessionStorage,
  p: Omit<PendingSignIn, "expiresAt">,
): Promise<PendingSignIn> {
  const added = { ...p, expiresAt: Date.now() + TTL_MS };
  const rows = await listPending(storage);
  await storage.set(KEY, JSON.stringify([...rows, added].slice(-MAX)));
  return added;
}

export async function dropPending(
  storage: SessionStorage,
  p: PendingSignIn,
): Promise<void> {
  const rows = (await listPending(storage)).filter(
    (r) => r.nonce !== p.nonce || r.expiresAt !== p.expiresAt,
  );
  if (rows.length) await storage.set(KEY, JSON.stringify(rows));
  else await storage.delete(KEY);
}

/** 128 random bits, base64url. Null when there is no secure random source. */
export function randomNonce(): string | null {
  if (typeof globalThis.crypto?.getRandomValues !== "function") return null;
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes))
    .replace(/=+$/, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

/**
 * The form of `redirectUri` the server stores: no query or fragment, scheme
 * and host in lower case. The code can only be redeemed with an exact match.
 */
export function canonicalRedirectUri(uri: string): string {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]+)([^?#]*)/i.exec(uri.trim());
  if (!m) {
    throw new AuthioError({
      code: AuthioErrorCode.InvalidArgument,
      message:
        `redirectUri must look like "myapp://auth" (a name after the two ` +
        `slashes is required), got "${uri}"`,
    });
  }
  return `${m[1]!.toLowerCase()}://${m[2]!.toLowerCase()}${m[3]}`;
}

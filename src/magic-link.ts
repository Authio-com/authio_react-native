// Magic-link helpers. The link in the email opens the browser, which hands the
// app a one-time code by deep link; see callback.ts for that half.

import type { HTTPClient } from "./http";
import { AuthioError, AuthioErrorCode } from "./errors";
import {
  addPending,
  canonicalRedirectUri,
  dropPending,
  randomNonce,
} from "./pending";
import type { SessionStorage } from "./types";

export interface SendMagicLinkArgs {
  /** Email or e.164 phone. Auth-core decides which channel to use. */
  destination: string;
  /** Where the user lands after clicking the link. e.g. `myapp://auth`. */
  redirectUri?: string;
  /**
   * Optional org to land the user into. Without this, multi-org users
   * land without an active org and pick one in the picker.
   */
  organizationId?: string;
}

/**
 * POST `/v1/auth/magic-link/send`. The server returns 202 with no body
 * on success. Caller errors (rate-limit, invalid destination) surface
 * as `AuthioError`.
 */
export async function sendMagicLink(
  http: HTTPClient,
  storage: SessionStorage,
  args: SendMagicLinkArgs,
): Promise<void> {
  if (!args.destination) {
    throw new AuthioError({
      code: AuthioErrorCode.InvalidArgument,
      message: "sendMagicLink: destination is required",
    });
  }
  const redirectUri = args.redirectUri && canonicalRedirectUri(args.redirectUri);
  // Without a secure random source the server makes the nonce up. We can then
  // only check that a link was asked for on this device, not which one.
  const pending = redirectUri
    ? await addPending(storage, { nonce: randomNonce(), redirectUri })
    : undefined;
  try {
    await http.send<unknown>({
      method: "POST",
      path: "/v1/auth/magic-link/send",
      body: {
        destination: args.destination,
        redirect_uri: redirectUri,
        organization_id: args.organizationId,
        client_state_nonce: pending?.nonce ?? undefined,
      },
    });
  } catch (e) {
    if (pending) await dropPending(storage, pending);
    throw e;
  }
}

/**
 * Lightweight URL parser. React Native / Hermes have URLSearchParams
 * but not always a full URL parser — and the deep-link URLs (e.g.
 * `myapp://auth?token=abc`) confuse some implementations. We grep the
 * query string ourselves.
 */
export function extractTokenFromUrl(url: string): string | null {
  return extractQueryParam(url, "token");
}

export function extractQueryParam(url: string, key: string): string | null {
  const q = url.indexOf("?");
  if (q < 0) return null;
  const hashIdx = url.indexOf("#", q + 1);
  const query = hashIdx >= 0 ? url.slice(q + 1, hashIdx) : url.slice(q + 1);
  for (const part of query.split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const k = eq >= 0 ? part.slice(0, eq) : part;
    const v = eq >= 0 ? part.slice(eq + 1) : "";
    if (decodeURIComponent(k) === key) {
      return decodeURIComponent(v);
    }
  }
  return null;
}

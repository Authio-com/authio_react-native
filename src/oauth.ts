// OAuth helpers.
//
// Mobile OAuth runs entirely in the system browser:
//   1. `signInWithOAuth({provider, redirectUri})` opens the authorize URL.
//   2. The app's deep-link scheme catches the callback URL.
//   3. The app forwards it to `consumeOAuthCallback(url)`, which redeems the
//      one-time code (see callback.ts) and settles the promise from step 1.

import type { HTTPClient } from "./http";
import { AuthioError, AuthioErrorCode } from "./errors";
import {
  addPending,
  canonicalRedirectUri,
  dropPending,
  randomNonce,
  type PendingSignIn,
} from "./pending";
import type { DecodedEnvelope } from "./wire";
import type { OAuthProvider, SessionStorage } from "./types";

interface PendingFlow {
  resolve: (env: DecodedEnvelope) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const pending = new Map<string, PendingFlow>();
export const DEFAULT_OAUTH_TIMEOUT_MS = 5 * 60 * 1000;

/** Reset internal state — test-only. */
export function __resetOAuthForTesting(): void {
  for (const flow of pending.values()) {
    clearTimeout(flow.timer);
  }
  pending.clear();
}

/** Settle the promise `signInWithOAuth` returned, if the app is still waiting. */
export function settleOAuth(state: string, result: DecodedEnvelope | Error): void {
  const flow = pending.get(state);
  if (!flow) return;
  if (result instanceof Error) flow.reject(result);
  else flow.resolve(result);
}

/**
 * `state` and the nonce are the CSRF defence, so a weak random source is not
 * acceptable here: fail with something the developer can act on.
 */
function requireNonce(): string {
  const nonce = randomNonce();
  if (!nonce) {
    throw new AuthioError({
      code: AuthioErrorCode.InvalidArgument,
      message:
        "signInWithOAuth: crypto.getRandomValues is unavailable. Install " +
        "react-native-get-random-values and import it first in your app entry.",
    });
  }
  return nonce;
}

export interface SignInWithOAuthArgs {
  provider: OAuthProvider;
  redirectUri: string;
  /** Where to land — pass through to the server. */
  organizationId?: string;
  /** Optional override of the system browser opener. */
  openURL?: (url: string) => Promise<unknown> | unknown;
  /** Per-call timeout in ms (default 5 min). */
  timeoutMs?: number;
  /** Optional pre-computed state — useful for tests. */
  state?: string;
}

export interface SignInWithOAuthHandle {
  /** Promise resolves once `consumeOAuthCallback` runs with matching state. */
  promise: Promise<DecodedEnvelope>;
  /** The state value embedded in the URL. */
  state: string;
  /** The full authorize URL we opened. */
  authorizeUrl: string;
  /** Abort the pending flow (rejects the promise). */
  cancel(): void;
}

/**
 * Start an OAuth flow. The returned promise resolves when the customer
 * app calls `consumeOAuthCallback(url)` with a matching `state`.
 *
 * Common usage:
 * ```
 * const session = await authio.signInWithOAuth({
 *   provider: "google",
 *   redirectUri: "myapp://auth",
 * });
 * ```
 */
export function startOAuth(
  http: HTTPClient,
  storage: SessionStorage,
  args: SignInWithOAuthArgs,
): SignInWithOAuthHandle {
  if (!args.provider) {
    throw new AuthioError({
      code: AuthioErrorCode.InvalidArgument,
      message: "signInWithOAuth: provider is required",
    });
  }
  if (!args.redirectUri) {
    throw new AuthioError({
      code: AuthioErrorCode.InvalidArgument,
      message: "signInWithOAuth: redirectUri is required",
    });
  }
  const opener = args.openURL;
  if (!opener) {
    throw new AuthioError({
      code: AuthioErrorCode.OAuthOpenerMissing,
      message:
        "signInWithOAuth: no openURL implementation available. Install " +
        "react-native or pass `openURL` in AuthioProvider options.",
    });
  }

  const redirectUri = canonicalRedirectUri(args.redirectUri);
  const nonce = requireNonce();
  const state = args.state ?? requireNonce();
  const authorizeUrl = http.buildURL(
    `/v1/auth/oauth/${encodeURIComponent(args.provider)}/authorize`,
    {
      // The browser can't send our headers, so the project goes in the URL.
      project_id: http.projectId,
      redirect_uri: redirectUri,
      signin_state: state,
      client_state_nonce: nonce,
      organization_id: args.organizationId,
    },
  );
  let saved: PendingSignIn | undefined;
  // Once the app has given up, a late callback must not sign the person in.
  const abandon = (message: string) => {
    const flow = pending.get(state);
    if (!flow) return;
    if (saved) void dropPending(storage, saved);
    flow.reject(
      new AuthioError({ code: AuthioErrorCode.OAuthCancelled, message }),
    );
  };

  const timeoutMs =
    args.timeoutMs !== undefined && args.timeoutMs > 0
      ? args.timeoutMs
      : DEFAULT_OAUTH_TIMEOUT_MS;
  const promise = new Promise<DecodedEnvelope>((resolve, reject) => {
    const flow: PendingFlow = {
      resolve: (env) => {
        clearTimeout(flow.timer);
        pending.delete(state);
        resolve(env);
      },
      reject: (err) => {
        clearTimeout(flow.timer);
        pending.delete(state);
        reject(err);
      },
      timer: setTimeout(
        () => abandon(`OAuth flow timed out after ${timeoutMs}ms`),
        timeoutMs,
      ),
    };
    pending.set(state, flow);
  });

  // Remember the sign-in before the browser opens: the OS may close the app
  // while it is in the background. Not awaited; a failure rejects the promise.
  void (async () => {
    try {
      saved = await addPending(storage, { nonce, redirectUri, state });
      if (!pending.has(state)) return void (await dropPending(storage, saved));
      await opener(authorizeUrl);
    } catch (e) {
      abandon(
        `failed to open authorize URL: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  })();

  return {
    promise,
    state,
    authorizeUrl,
    cancel: () => abandon("OAuth flow cancelled"),
  };
}

/** Internal: number of pending flows. For tests/debugging. */
export function _pendingCount(): number {
  return pending.size;
}

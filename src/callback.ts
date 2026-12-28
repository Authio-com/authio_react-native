// Turns the deep link that ends an OAuth or email-link sign-in into a session.

import { AuthioError, AuthioErrorCode } from "./errors";
import type { HTTPClient } from "./http";
import { extractQueryParam } from "./magic-link";
import { settleOAuth } from "./oauth";
import { dropPending, listPending } from "./pending";
import type { SessionEnvelopeWire, SessionStorage } from "./types";
import { decodeEnvelope, type DecodedEnvelope } from "./wire";

// Apps often hear the same link twice (getInitialURL and the url event). The
// code works once, so both callers share one exchange.
const inFlight = new Map<string, Promise<DecodedEnvelope>>();

export function consumeCallback(
  http: HTTPClient,
  storage: SessionStorage,
  url: string,
  errorCode: string,
): Promise<DecodedEnvelope> {
  const key =
    extractQueryParam(url, "code") ?? extractQueryParam(url, "token") ?? url;
  const running = inFlight.get(key);
  if (running) return running;
  const run = consume(http, storage, url, errorCode).finally(() =>
    inFlight.delete(key),
  );
  inFlight.set(key, run);
  return run;
}

async function consume(
  http: HTTPClient,
  storage: SessionStorage,
  url: string,
  errorCode: string,
): Promise<DecodedEnvelope> {
  const state = extractQueryParam(url, "state");

  const error = extractQueryParam(url, "error");
  if (error) {
    const description = extractQueryParam(url, "error_description") ?? error;
    const err = new AuthioError({
      code: AuthioErrorCode.OAuthCancelled,
      message: `sign-in was not completed: ${description}`,
      details: { error, description },
    });
    if (state) settleOAuth(state, err);
    throw err;
  }

  const code = extractQueryParam(url, "code");
  if (!code) {
    // An app that opens the emailed https link itself gets the raw token.
    const token = extractQueryParam(url, "token");
    if (token) {
      return decodeEnvelope(
        await http.send<SessionEnvelopeWire>({
          method: "POST",
          path: "/v1/auth/magic-link/callback",
          query: { token },
        }),
      );
    }
    throw new AuthioError({
      code: errorCode,
      message: "the sign-in link has no 'code' or 'token'",
    });
  }

  const nonce = extractQueryParam(url, "client_state_nonce");
  const rows = await listPending(storage);
  const pending =
    rows.find((p) => p.nonce !== null && p.nonce === nonce) ??
    rows.reverse().find((p) => p.nonce === null);
  if (!pending || !nonce || (pending.state ?? null) !== state) {
    throw new AuthioError({
      code: errorCode,
      message:
        "this sign-in was not started on this device, or it has expired. " +
        "Start again from the app.",
    });
  }

  try {
    const env = decodeEnvelope(
      await http.send<SessionEnvelopeWire>({
        method: "POST",
        path: "/v1/auth/session-handoff/exchange",
        body: {
          code,
          redirect_uri: pending.redirectUri,
          client_state_nonce: nonce,
        },
      }),
    );
    await dropPending(storage, pending);
    if (state) settleOAuth(state, env);
    return env;
  } catch (e) {
    // The code survives a network or server failure, so the app may pass the
    // same link again. Any other refusal is final.
    if (e instanceof AuthioError && e.status >= 400 && e.status < 500) {
      await dropPending(storage, pending);
    }
    if (state) settleOAuth(state, e as Error);
    throw e;
  }
}

// The return leg of email-link and OAuth sign-in, against a stand-in for
// auth-core's /v1/auth/session-handoff/exchange that keeps its rules.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthioClient } from "../client";
import { __resetOAuthForTesting } from "../oauth";
import { MemoryStorage } from "../storage";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });

const ENVELOPE = {
  session_id: "sess_1",
  access_token: "at_1",
  refresh_token: "rt_1",
  expires_at: "2099-01-01T00:00:00Z",
  user: { id: "usr_1", email: "x@y.com", email_verified: true },
};

/** One started sign-in on the server, and the link the browser opens after it. */
function server() {
  const codes = new Map<string, { nonce: string; redirectUri: string }>();
  let n = 0;
  const finish = (redirectUri: string, nonce: string | null, state?: string) => {
    const code = `code_${++n}`;
    const bound = nonce ?? "server_minted";
    codes.set(code, { nonce: bound, redirectUri });
    const q = new URLSearchParams({ code, client_state_nonce: bound });
    if (state) q.set("state", state);
    return `${redirectUri}?${q}`;
  };
  const s = {
    failNext: 0,
    lastLink: "",
    finishOAuth: (authorizeUrl: string) => {
      const q = new URL(authorizeUrl).searchParams;
      return finish(
        q.get("redirect_uri")!,
        q.get("client_state_nonce"),
        q.get("signin_state") ?? undefined,
      );
    },
    fetch: vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse((init.body as string) ?? "{}");
      if (url.endsWith("/magic-link/send")) {
        s.lastLink = finish(body.redirect_uri, body.client_state_nonce ?? null);
        return new Response(null, { status: 202 });
      }
      if (url.includes("/magic-link/callback")) {
        return json(200, ENVELOPE);
      }
      if (url.endsWith("/session-handoff/exchange")) {
        if (s.failNext) return json(s.failNext--, { code: "unavailable" });
        const known = codes.get(body.code);
        if (!known || known.nonce !== body.client_state_nonce) {
          return json(400, { code: "invalid_handoff" });
        }
        if (known.redirectUri !== body.redirect_uri) {
          return json(400, { code: "handoff_binding_mismatch" });
        }
        codes.delete(body.code);
        return json(200, ENVELOPE);
      }
      return json(404, {});
    }),
  };
  return s;
}

function device(s: ReturnType<typeof server>, storage = new MemoryStorage()) {
  const openURL = vi.fn(async (_url: string) => undefined);
  const client = new AuthioClient({
    publishableKey: "pk",
    projectId: "proj_1",
    storage,
    openURL,
    fetch: s.fetch as unknown as typeof fetch,
  });
  return { client, openURL, storage };
}

beforeEach(() => __resetOAuthForTesting());

describe("email link", () => {
  it("signs in and saves the session", async () => {
    const s = server();
    const { client } = device(s);
    await client.sendMagicLink({
      destination: "x@y.com",
      redirectUri: "MyApp://auth?from=email",
    });
    const session = await client.consumeMagicLinkCallback(s.lastLink);
    expect(session).toMatchObject({ sessionId: "sess_1", userId: "usr_1" });
    expect(await client.loadSession()).toEqual(session);
  });

  it("still works after the OS closed the app", async () => {
    const s = server();
    const { client, storage } = device(s);
    await client.sendMagicLink({ destination: "x@y.com", redirectUri: "myapp://auth" });
    await expect(
      device(s, storage).client.consumeMagicLinkCallback(s.lastLink),
    ).resolves.toMatchObject({ sessionId: "sess_1" });
  });

  it("accepts an older link after a second one was requested", async () => {
    const s = server();
    const { client } = device(s);
    const send = () =>
      client.sendMagicLink({ destination: "x@y.com", redirectUri: "myapp://auth" });
    await send();
    const first = s.lastLink;
    await send();
    await expect(client.consumeMagicLinkCallback(first)).resolves.toBeTruthy();
  });

  it("refuses a link this device never asked for", async () => {
    const s = server();
    await device(s).client.sendMagicLink({
      destination: "attacker@y.com",
      redirectUri: "myapp://auth",
    });
    const victim = device(s).client;
    await victim.sendMagicLink({ destination: "x@y.com", redirectUri: "other://auth" });
    s.fetch.mockClear();
    await expect(
      victim.consumeMagicLinkCallback(
        "myapp://auth?code=code_1&client_state_nonce=not_ours",
      ),
    ).rejects.toMatchObject({ code: "magic_link_invalid_callback" });
    expect(s.fetch).not.toHaveBeenCalled();
  });

  it("refuses a raw magic-link token this device never asked for", async () => {
    const s = server();
    const victim = device(s).client;
    s.fetch.mockClear();
    await expect(
      victim.consumeMagicLinkCallback("myapp://auth?token=tok_attacker&client_state_nonce=not_ours"),
    ).rejects.toMatchObject({ code: "magic_link_invalid_callback" });
    await expect(
      victim.consumeMagicLinkCallback("myapp://auth?token=tok_attacker"),
    ).rejects.toMatchObject({ code: "magic_link_invalid_callback" });
    expect(s.fetch).not.toHaveBeenCalled();
  });

  it("refuses a raw token that carries another sign-in's nonce", async () => {
    const s = server();
    const { client } = device(s);
    await client.sendMagicLink({ destination: "x@y.com", redirectUri: "myapp://auth" });
    s.fetch.mockClear();
    await expect(
      client.consumeMagicLinkCallback("myapp://auth?token=tok_1&client_state_nonce=someone_else"),
    ).rejects.toMatchObject({ code: "magic_link_invalid_callback" });
    expect(s.fetch).not.toHaveBeenCalled();
  });

  it("accepts a raw token from a sign-in this device started, once", async () => {
    const s = server();
    const { client } = device(s);
    await client.sendMagicLink({ destination: "x@y.com", redirectUri: "myapp://auth" });
    const link = s.lastLink.replace(/code=code_\d+/, "token=tok_1");
    await expect(client.consumeMagicLinkCallback(link)).resolves.toMatchObject({
      sessionId: "sess_1",
    });
    await expect(client.consumeMagicLinkCallback(link)).rejects.toMatchObject({
      code: "magic_link_invalid_callback",
    });
  });

  it("works without a secure random source, but only once a link was requested", async () => {
    vi.stubGlobal("crypto", {});
    try {
      const s = server();
      const { client } = device(s);
      await expect(
        client.consumeMagicLinkCallback("myapp://auth?code=c&client_state_nonce=n"),
      ).rejects.toMatchObject({ code: "magic_link_invalid_callback" });
      await client.sendMagicLink({ destination: "x@y.com", redirectUri: "myapp://auth" });
      await expect(client.consumeMagicLinkCallback(s.lastLink)).resolves.toBeTruthy();
      expect(() =>
        client.startOAuth({ provider: "google", redirectUri: "myapp://auth" }),
      ).toThrow(/react-native-get-random-values/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([429, 503])("lets the app retry the same link after a %i", async (status) => {
    const s = server();
    const { client } = device(s);
    await client.sendMagicLink({ destination: "x@y.com", redirectUri: "myapp://auth" });
    s.failNext = status;
    await expect(client.consumeMagicLinkCallback(s.lastLink)).rejects.toMatchObject({
      status,
    });
    s.failNext = 0;
    await expect(client.consumeMagicLinkCallback(s.lastLink)).resolves.toBeTruthy();
  });

  it("redeems a link once when the app hears it twice, and refuses a replay", async () => {
    const s = server();
    const { client } = device(s);
    await client.sendMagicLink({ destination: "x@y.com", redirectUri: "myapp://auth" });
    s.fetch.mockClear();
    await Promise.all([
      client.consumeMagicLinkCallback(s.lastLink),
      client.consumeMagicLinkCallback(s.lastLink),
    ]);
    expect(s.fetch).toHaveBeenCalledOnce();
    await expect(client.consumeMagicLinkCallback(s.lastLink)).rejects.toMatchObject({
      code: "magic_link_invalid_callback",
    });
  });

  it("explains a redirect the server could never return to", async () => {
    await expect(
      device(server()).client.sendMagicLink({
        destination: "x@y.com",
        redirectUri: "myapp:///auth",
      }),
    ).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("OAuth", () => {
  const args = { provider: "google", redirectUri: "myapp://auth" } as const;

  it("names the project in the URL and resolves signInWithOAuth", async () => {
    const s = server();
    const { client, openURL } = device(s);
    const signedIn = client.signInWithOAuth(args);
    await vi.waitFor(() => expect(openURL).toHaveBeenCalled());
    const url = openURL.mock.calls[0]![0];
    expect(url).toMatch(/^https:\/\/identity\.authio\.com\/v1\/auth\/oauth\/google\/authorize\?/);
    expect(new URL(url).searchParams.get("project_id")).toBe("proj_1");
    const link = s.finishOAuth(url);
    await client.consumeOAuthCallback(link);
    await expect(signedIn).resolves.toMatchObject({ accessToken: "at_1" });
  });

  it("still works after the OS closed the app", async () => {
    const s = server();
    const { client, openURL, storage } = device(s);
    const handle = client.startOAuth(args);
    await vi.waitFor(() => expect(openURL).toHaveBeenCalled());
    __resetOAuthForTesting();
    await expect(
      device(s, storage).client.consumeOAuthCallback(s.finishOAuth(handle.authorizeUrl)),
    ).resolves.toMatchObject({ sessionId: "sess_1" });
  });

  it("does not sign in after the app cancelled", async () => {
    const s = server();
    const { client, openURL } = device(s);
    const handle = client.startOAuth(args);
    const rejected = expect(handle.promise).rejects.toMatchObject({ code: "oauth_cancelled" });
    await vi.waitFor(() => expect(openURL).toHaveBeenCalled());
    handle.cancel();
    await rejected;
    await expect(
      client.consumeOAuthCallback(s.finishOAuth(handle.authorizeUrl)),
    ).rejects.toMatchObject({ code: "oauth_invalid_callback" });
  });

  it("refuses the right code with the wrong state", async () => {
    const s = server();
    const { client, openURL } = device(s);
    const handle = client.startOAuth(args);
    await vi.waitFor(() => expect(openURL).toHaveBeenCalled());
    const link = s.finishOAuth(handle.authorizeUrl).replace(/state=[^&]*$/, "state=other");
    await expect(client.consumeOAuthCallback(link)).rejects.toMatchObject({
      code: "oauth_invalid_callback",
    });
    const rejected = handle.promise.catch(() => undefined);
    handle.cancel();
    await rejected;
  });
});

it("reports an extra sign-in step instead of a broken session", async () => {
  const { client, storage } = device({
    ...server(),
    fetch: vi.fn(async () => json(200, { decision: "step_up", challenge_id: "chl_1" })),
  });
  await storage.set(
    "authio.pending",
    JSON.stringify([{ nonce: "n_1", redirectUri: "https://example.com/a", expiresAt: Date.now() + 60_000 }]),
  );
  await expect(
    client.consumeMagicLinkCallback("https://example.com/a?token=t&client_state_nonce=n_1"),
  ).rejects.toMatchObject({ code: "step_up_required" });
  expect(await client.loadSession()).toBeNull();
});

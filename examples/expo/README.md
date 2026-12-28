# Authio React Native Example (Expo)

A minimal Expo Router app that demonstrates every flow `@useauthio/react-native`
ships:

- Sign in with passkey (discoverable or scoped)
- Sign up with passkey
- Magic link (email)
- OAuth (Google) via deep link
- Multi-org membership list + switch
- Sign out

## Run it

```sh
cd examples/expo
pnpm install
EXPO_PUBLIC_AUTHIO_PUBLISHABLE_KEY=pk_test_xxx \
EXPO_PUBLIC_AUTHIO_PROJECT_ID=proj_xxx \
pnpm start
```

Then press `i` for iOS Simulator or `a` for Android Emulator.

> Passkeys only work on real devices on iOS (Simulator does not have a
> passkey provider). Magic link + OAuth flows work in Simulator.

## How the SDK is wired

`app/_layout.tsx` mounts `<AuthioProvider>` once at the root. `app/index.tsx`
uses the hooks (`useUser`, `useOrganizations`, `useActiveOrganization`,
`useSwitchOrganization`, `useSignOut`) to drive UI and calls into the
imperative `client` for the sign-in actions.

Deep links arrive in `Linking.addEventListener("url", …)`. Email links and OAuth
both come back with a one-time `code`; `client.consumeOAuthCallback(url)` turns
it into a session, which goes to `authio.setSession(session)`.

## Custom domain / RP ID

The WebAuthn RP ID must match the domain that serves your Authio API. To
use a custom domain, update `app.json`'s `associatedDomains` / Android
Asset Links and the Authio project's `webauthn_rp_id` accordingly.

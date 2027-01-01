# Changelog

All notable changes to `@useauthio/react-native` are documented here. This
project adheres to [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.0] — 2027-01-01

### Security
- A deep link with a raw magic-link `token` is accepted only when it carries the `client_state_nonce` of a sign-in this device started. Before, a `token` link was redeemed without any pending-sign-in check. Such links now fail with `magic_link_invalid_callback` before a request is made. The pending sign-in is dropped after a successful redemption.

### Breaking
- Magic links requested on another device or on the web no longer complete in the app.

## [0.3.1] — 2026-12-27

0.3.0 was tagged but never published to npm.

Sign-in by email link, by OAuth and with passkeys did not work in 0.2.0 without
workarounds. Existing workarounds keep working.

### Added
- `projectId` on `AuthioProvider` and `AuthioClient`. Sign-in needs it.
- `passkeyOrigin`: the website your passkeys belong to.
- `step_up_required` error when the server wants an extra sign-in step.

### Fixed
- Email links and OAuth: redeem the one-time code the server returns. They also
  survive the OS closing the app, and can be retried after a network failure.
- Links are accepted only on the device that started the sign-in.
- Passkeys: read the server's options, and send only fields it accepts.
- The default address was the management API; it is now `identity.authio.com`.
- `setSession` loads the user, so the hooks show them as signed in, and
  `refresh` no longer uses an old session.
- Released apps could not load `react-native-passkey`, AsyncStorage or
  `Linking`. The package now ships one CommonJS build that Metro can read.

### Android passkeys
- The Authio API now accepts them. Add your app's signing certificate to the
  project first; see the README.

## [0.2.0] — 2026-06-12

### Changed
- **Renamed npm package `@authio/react-native` → `@useauthio/react-native`.** The
  original `@authio` scope could not be claimed on npm, so every Authio
  SDK now publishes under the organization scope `@useauthio`. Install
  with `npm install @useauthio/react-native` and update imports accordingly.
  The old `@authio/react-native` name is retired; releases below this entry were
  published (or prepared) under the old name and are kept for history.


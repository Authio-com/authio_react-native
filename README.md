<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/logo-dark.png">
    <img alt="Authio" src=".github/logo-light.png" width="220">
  </picture>
</p>

# @useauthio/react-native

> Part of **[Authio Lobby](https://authio.com/products/lobby)** —
> Authio's drop-in passwordless authentication. Learn more at
> https://authio.com/products/lobby.

Authio React Native SDK — passwordless, multi-org auth for iOS, Android, and
Expo apps. Native passkeys (`react-native-passkey`), magic link, OAuth via
deep link, and a session API where a single user can carry multiple
organization memberships.

The public surface mirrors the
[Swift](https://github.com/authio-com/authio_swift) and
[Kotlin](https://github.com/authio-com/authio_kotlin) SDKs, so docs and patterns
are 1:1 across platforms.

## Install

```bash
pnpm add @useauthio/react-native
# Optional peer deps — install the ones you actually use:
pnpm add react-native-passkey                       # passkeys
pnpm add @react-native-async-storage/async-storage  # session persistence
```

The SDK degrades cleanly: if `react-native-passkey` isn't installed, passkey
calls throw `AuthioError({ code: "passkey_module_missing" })`. If
AsyncStorage isn't installed, the SDK falls back to in-memory storage.

## Quick start

```tsx
// App.tsx
import { AuthioProvider } from "@useauthio/react-native";

export default function App() {
  return (
    <AuthioProvider
      publishableKey={process.env.EXPO_PUBLIC_AUTHIO_PUBLISHABLE_KEY!}
      projectId={process.env.EXPO_PUBLIC_AUTHIO_PROJECT_ID!}
      passkeyOrigin="https://example.com" // only for passkeys: your website
    >
      <RootStack />
    </AuthioProvider>
  );
}
```

```tsx
// SignInScreen.tsx
import {
  useAuthio,
  useUser,
  useOrganizations,
  useActiveOrganization,
  useSwitchOrganization,
} from "@useauthio/react-native";

export default function SignInScreen() {
  const authio = useAuthio();
  const { user, isLoaded, isSignedIn } = useUser();
  const { memberships } = useOrganizations();
  const { organization, role } = useActiveOrganization();
  const switchOrg = useSwitchOrganization();

  if (!isLoaded) return null;
  if (!isSignedIn) {
    return (
      <Button
        title="Sign in with passkey"
        onPress={async () =>
          authio.setSession(await authio.client.signInWithPasskey())
        }
      />
    );
  }
  return (
    <View>
      <Text>Hello, {user!.email}</Text>
      <Text>Active org: {organization?.name} • {role}</Text>
      {memberships.map((m) => (
        <Button
          key={m.id}
          title={`Switch to ${m.organization.name}`}
          onPress={() => switchOrg(m.organizationId)}
        />
      ))}
    </View>
  );
}
```

## Sign-in flows

Each sign-in method returns a session. Pass it to `authio.setSession(session)`
so the hooks see the person as signed in.

```ts
const { client, setSession } = useAuthio();

// Passkey
await setSession(await client.signInWithPasskey());          // discoverable
await setSession(await client.signInWithPasskey({ email })); // scoped
await setSession(await client.signUpWithPasskey({ email }));

// Email link: ends in your deep-link handler, below
await client.sendMagicLink({
  destination: "user@example.com",
  redirectUri: "myapp://auth",
});

// Google and others: opens the system browser, ends in the same handler
await client.signInWithOAuth({
  provider: "google",
  redirectUri: "myapp://auth",
});

// Organizations and sign-out
await authio.switchOrganization("org_...");
await authio.signOut();
```

## Deep links

Email links and OAuth both return to your app with a one-time code. Declare a
scheme (e.g. `myapp`) and hand the link over. Handle the link that opened the
app too: the OS may close it while the browser is in front.

```ts
useEffect(() => {
  const handle = async (url: string | null) => {
    if (!url || !/[?&](code|error)=/.test(url)) return;
    try {
      await setSession(await client.consumeOAuthCallback(url)); // email links too
    } catch (e) {
      // e.code: "oauth_cancelled", "oauth_invalid_callback", ...
    }
  };
  void Linking.getInitialURL().then(handle);
  const sub = Linking.addEventListener("url", ({ url }) => void handle(url));
  return () => sub.remove();
}, [client, setSession]);
```

A link that carries a raw `token` instead of a `code` is accepted only when it also carries the `client_state_nonce` of a sign-in this device started with `sendMagicLink`. Any other link is refused with `magic_link_invalid_callback` before a request is made. A magic link requested on another device, or on the web, does not complete in the app.

- `redirectUri` needs a name after the slashes: `myapp://auth`, not `myapp:///auth`.
- A link only works on the device that asked for it, within 15 minutes. This
  stops someone signing a person into the wrong account by sending them a link.
- Passkeys belong to your website, which you pass as `passkeyOrigin`. iOS and
  Android only offer them once the site and Authio both know your app: follow
  [Mobile considerations](https://docs.authio.com/guides/webauthn-custom-domains#mobile).
  On Android, `rp_origin_invalid` means the app's signing certificate is not
  listed under **Developer → Allowed origins**.
- OAuth needs a secure random source. If your app has no
  `crypto.getRandomValues`, install `react-native-get-random-values` and import
  it first in your entry file.

## Custom session storage

By default, sessions persist via `@react-native-async-storage/async-storage`.
For production you should typically use the iOS Keychain / Android Keystore
via `react-native-keychain`. Pass a `storage` implementation to either
`AuthioProvider` or `AuthioClient`:

```ts
import * as Keychain from "react-native-keychain";

const storage = {
  async get(key: string) {
    const c = await Keychain.getGenericPassword({ service: key });
    return c ? c.password : null;
  },
  async set(key: string, value: string) {
    await Keychain.setGenericPassword(key, value, { service: key });
  },
  async delete(key: string) {
    await Keychain.resetGenericPassword({ service: key });
  },
};

<AuthioProvider publishableKey={...} projectId={...} storage={storage}>
  <App />
</AuthioProvider>
```

## Errors

All SDK methods reject with `AuthioError` carrying:

```ts
class AuthioError extends Error {
  code: string;       // e.g. "passkey_module_missing", "invalid_credential"
  status: number;     // HTTP status when server-side, 0 otherwise
  requestId?: string; // Authio request ID for support tickets
}
```

Stable local codes are in `AuthioErrorCode`:

| code                        | when                                          |
|-----------------------------|-----------------------------------------------|
| `passkey_module_missing`    | `react-native-passkey` not installed          |
| `passkey_cancelled`         | User dismissed the OS prompt                  |
| `oauth_cancelled`           | OAuth flow cancelled or timed out             |
| `oauth_invalid_callback`    | Link not started on this device, expired, or malformed |
| `magic_link_invalid_callback` | Link not started on this device, expired, or malformed |
| `step_up_required`          | The server wants an extra sign-in step        |
| `network_error`             | `fetch` itself failed                         |
| `server_error`              | Non-2xx with no specific server code          |

## Hooks reference

| hook | returns |
|------|---------|
| `useAuthio()` | full context: `client`, `session`, `user`, `memberships`, `refresh`, `signOut`, `switchOrganization` |
| `useUser()` | `{ user, session, isLoaded, isSignedIn }` |
| `useOrganizations()` | `{ memberships, isLoaded }` |
| `useActiveOrganization()` | `{ organization, role }` |
| `useSwitchOrganization()` | `(organizationId: string) => Promise<void>` |
| `useSignOut()` | `() => Promise<void>` |

## Example

A complete Expo Router example is in `examples/expo/`. See
`examples/expo/README.md` for run instructions.

## License

MIT

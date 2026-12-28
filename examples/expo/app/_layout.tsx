import * as React from "react";
import { Slot } from "expo-router";
import { AuthioProvider } from "@useauthio/react-native";

const PUBLISHABLE_KEY =
  process.env.EXPO_PUBLIC_AUTHIO_PUBLISHABLE_KEY ?? "pk_test_replace_me";
const PROJECT_ID =
  process.env.EXPO_PUBLIC_AUTHIO_PROJECT_ID ?? "proj_replace_me";

export default function RootLayout(): React.JSX.Element {
  return (
    <AuthioProvider publishableKey={PUBLISHABLE_KEY} projectId={PROJECT_ID}>
      <Slot />
    </AuthioProvider>
  );
}

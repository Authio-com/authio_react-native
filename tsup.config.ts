import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/client.ts", "src/hooks.ts", "src/provider.tsx", "src/types.ts"],
  // CommonJS only. In an ES module build esbuild turns require("react-native")
  // into a shim that Metro can't see, so released apps could load neither
  // passkeys nor storage. Every entry in package.json runs dist/index.js, so
  // there is one copy of the React context.
  format: ["cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
  outDir: "dist",
  external: [
    "react",
    "react-native",
    "react-native-passkey",
    "expo-application",
    "@react-native-async-storage/async-storage",
  ],
  target: "es2020",
});

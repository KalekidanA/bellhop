// Bundles src/worker.ts → dist/worker.mjs (self-contained, runs with plain `node` in the Docker image).
import { build } from "esbuild";

await build({
  entryPoints: ["src/worker.ts"],
  outfile: "dist/worker.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: "linked",
  legalComments: "none",
  logLevel: "warning",
  // Native/optional add-ons pg and friends probe for at runtime.
  external: ["pg-native", "canvas", "@napi-rs/canvas"],
  // `server-only` throws outside React Server Components; the worker is server code by definition.
  alias: { "server-only": "./scripts/empty.mjs" },
  // Some bundled CommonJS deps call require(); give ESM output a real one.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url); process.env.OSTEL_ROLE ??= 'worker';" },
});
console.info("dist/worker.mjs built");

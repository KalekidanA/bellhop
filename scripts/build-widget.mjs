// Builds widget/widget.ts → public/widget.js and fails if it is 25KB+ gzipped.
import { build } from "esbuild";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const LIMIT = 25 * 1024;
const out = "public/widget.js";
await build({
  entryPoints: ["widget/widget.ts"],
  outfile: out,
  bundle: true,
  minify: true,
  format: "iife",
  target: "es2019",
  legalComments: "none",
  logLevel: "warning",
});
const code = readFileSync(out);
// Content-hashed copy for long-lived immutable caching (`/widget.<hash>.js`); `/widget.js` stays the
// stable install URL with a short cache. Old hashed copies are removed.
const hash = createHash("sha256").update(code).digest("hex").slice(0, 10);
for (const f of readdirSync("public")) if (/^widget\.[0-9a-f]{10}\.js$/.test(f)) rmSync(`public/${f}`);
writeFileSync(`public/widget.${hash}.js`, code);
writeFileSync("public/widget-manifest.json", JSON.stringify({ file: `/widget.${hash}.js` }) + "\n");
const size = gzipSync(code, { level: 9 }).length;
console.info(`widget.js: ${(size / 1024).toFixed(1)} KB gzipped (limit ${LIMIT / 1024} KB)`);
if (size >= LIMIT) {
  console.error("widget.js is over the size limit.");
  process.exit(1);
}

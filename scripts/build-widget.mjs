// Builds widget/widget.ts → public/widget.js and fails if it is 25KB+ gzipped.
import { build } from "esbuild";
import { gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";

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
const size = gzipSync(readFileSync(out), { level: 9 }).length;
console.info(`widget.js: ${(size / 1024).toFixed(1)} KB gzipped (limit ${LIMIT / 1024} KB)`);
if (size >= LIMIT) {
  console.error("widget.js is over the size limit.");
  process.exit(1);
}

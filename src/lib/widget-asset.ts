import { readFileSync } from "node:fs";
import { join } from "node:path";

let cached: string | null = null;

/** Versioned, immutable widget URL (`/widget.<hash>.js`) for pages we render ourselves; falls back to `/widget.js`. */
export function widgetScriptPath() {
  if (cached && process.env.NODE_ENV === "production") return cached;
  try {
    const { file } = JSON.parse(readFileSync(join(process.cwd(), "public/widget-manifest.json"), "utf8")) as { file?: string };
    cached = file && /^\/widget\.[0-9a-f]{10}\.js$/.test(file) ? file : "/widget.js";
  } catch {
    cached = "/widget.js";
  }
  return cached;
}

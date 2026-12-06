import { randomUUID } from "node:crypto";
import { redactSecrets } from "@/lib/ai/keys";

// Structured logs: one JSON line per event on stdout/stderr (Railway/Docker collect them), with
// secrets redacted. Errors also go to Sentry when SENTRY_DSN is set (plain HTTP, no SDK).
type Level = "info" | "warn" | "error";
type Fields = Record<string, unknown>;

const redactValue = (v: unknown): unknown =>
  typeof v === "string" ? redactSecrets(v) : v instanceof Error ? redactSecrets(v.message) : v;

export function redactFields(fields: Fields): Fields {
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, /^(api_?key|key|secret|token|password|authorization|cookie)$/i.test(k) ? "[redacted]" : redactValue(v)]));
}

function write(level: Level, event: string, fields: Fields = {}) {
  const line = JSON.stringify({ t: new Date().toISOString(), level, event, role: process.env.OSTEL_ROLE ?? "web", ...redactFields(fields) });
  if (level === "info") console.info(line);
  else if (level === "warn") console.warn(line);
  else console.error(line);
  if (level === "error") void captureError(event, fields);
}

export const log = {
  info: (event: string, fields?: Fields) => write("info", event, fields),
  warn: (event: string, fields?: Fields) => write("warn", event, fields),
  error: (event: string, fields?: Fields) => write("error", event, fields),
};

type Dsn = { endpoint: string; key: string; dsn: string };
export function parseDsn(dsn: string | undefined): Dsn | null {
  if (!dsn) return null;
  try {
    const u = new URL(dsn);
    const project = u.pathname.split("/").filter(Boolean).pop();
    if (!u.username || !project) return null;
    return { endpoint: `${u.protocol}//${u.host}/api/${project}/envelope/`, key: u.username, dsn };
  } catch {
    return null;
  }
}

const sent = { windowStart: 0, count: 0 };
const MAX_PER_MINUTE = 30;

/** Builds a Sentry envelope for one error event (everything redacted). */
export function sentryEnvelope(dsn: string, message: string, fields: Fields, now = new Date()) {
  const eventId = randomUUID().replace(/-/g, "");
  const clean = redactFields(fields);
  const event = {
    event_id: eventId,
    timestamp: now.getTime() / 1000,
    platform: "node",
    level: "error",
    environment: process.env.NODE_ENV ?? "development",
    server_name: process.env.OSTEL_ROLE ?? "web",
    message: { formatted: redactSecrets(message) },
    extra: clean,
  };
  return [JSON.stringify({ event_id: eventId, dsn, sent_at: now.toISOString() }), JSON.stringify({ type: "event" }), JSON.stringify(event)].join("\n");
}

/** Sends an error to Sentry if configured. Never throws; at most 30 events a minute per process. */
export async function captureError(message: string, fields: Fields = {}, dsnValue = process.env.SENTRY_DSN) {
  const dsn = parseDsn(dsnValue);
  if (!dsn) return;
  const now = Date.now();
  if (now - sent.windowStart > 60_000) Object.assign(sent, { windowStart: now, count: 0 });
  if (++sent.count > MAX_PER_MINUTE) return;
  try {
    await fetch(dsn.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${dsn.key}, sentry_client=ostel/1.0`,
      },
      body: sentryEnvelope(dsn.dsn, message, fields),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Monitoring must never take the app down.
  }
}

import { createHash, randomBytes } from "node:crypto";
import type { RateLimiter } from "@/lib/rate-limit";

// Public REST API v1 keys: `ostk_` + 48 hex chars (192 bits). Only the SHA-256 hash is stored, so a
// fast hash is fine (the secret is random, not a password). Hex keeps it inside the log redaction regex.
export const API_KEY_PREFIX = "ostk_";
const KEY_RE = /^ostk_[0-9a-f]{48}$/;

export type ApiScopeName = "READ" | "WRITE";
export type ApiNeed = "read" | "write";

/** Per key: 60 requests burst, refilled at 1 per second (60/minute). */
export const API_RATE: [number, number] = [60, 1];
/** Per IP, for requests with a missing/unknown/revoked key: 10 burst, 1 every 6 s. */
export const API_BAD_AUTH_RATE: [number, number] = [10, 1 / 6];

export const hashApiKey = (token: string) => createHash("sha256").update(token).digest("hex");

export function generateApiKey() {
  const token = `${API_KEY_PREFIX}${randomBytes(24).toString("hex")}`;
  return { token, hash: hashApiKey(token), prefix: token.slice(0, 12) };
}

/** `Authorization: Bearer ostk_…` → the key, or null if missing/malformed. */
export function parseBearer(header: string | null | undefined) {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "");
  return m && KEY_RE.test(m[1]!) ? m[1]! : null;
}

/** WRITE keys can also read; READ keys can only read. */
export const scopeAllows = (scope: ApiScopeName, need: ApiNeed) => need === "read" || scope === "WRITE";

export type ApiKeyRecord = { id: string; workspaceId: string; scope: ApiScopeName; revokedAt: Date | null; createdById: string | null };

export type ApiAuthResult =
  | { ok: true; key: ApiKeyRecord }
  | { ok: false; status: 401 | 403 | 429; code: string; message: string; retryAfter?: number };

/**
 * Authenticates one API request. Pure apart from the injected lookup and limiters, so it's unit-tested.
 * Order: bad-auth IP limit → key lookup → scope → per-key rate limit.
 */
export async function authenticateApiKey(o: {
  authorization: string | null;
  ip: string;
  need: ApiNeed;
  findByHash: (hash: string) => Promise<ApiKeyRecord | null>;
  keyLimiter: Pick<RateLimiter, "take">;
  badAuthLimiter: Pick<RateLimiter, "take">;
}): Promise<ApiAuthResult> {
  const token = parseBearer(o.authorization);
  const key = token ? await o.findByHash(hashApiKey(token)) : null;
  if (!key || key.revokedAt) {
    const wait = o.badAuthLimiter.take(o.ip);
    if (wait) return { ok: false, status: 429, code: "rate_limited", message: "Too many requests with an invalid API key.", retryAfter: wait };
    return {
      ok: false,
      status: 401,
      code: "unauthorized",
      message: token ? (key?.revokedAt ? "This API key was revoked." : "Unknown API key.") : "Send your API key as `Authorization: Bearer ostk_…`.",
    };
  }
  if (!scopeAllows(key.scope, o.need)) return { ok: false, status: 403, code: "forbidden", message: "This API key is read-only. Create a read & write key to make changes." };
  const wait = o.keyLimiter.take(key.id);
  if (wait) return { ok: false, status: 429, code: "rate_limited", message: "Rate limit reached (60 requests a minute per key).", retryAfter: wait };
  return { ok: true, key };
}

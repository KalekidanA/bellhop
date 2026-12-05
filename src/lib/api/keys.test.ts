import { describe, expect, it } from "vitest";
import { RateLimiter } from "@/lib/rate-limit";
import { redactSecrets } from "@/lib/ai/keys";
import { API_RATE, authenticateApiKey, generateApiKey, hashApiKey, parseBearer, scopeAllows, type ApiKeyRecord } from "./keys";

function setup(records: (ApiKeyRecord & { token: string })[], now = { t: 0 }) {
  const byHash = new Map(records.map((r) => [hashApiKey(r.token), r]));
  const keyLimiter = new RateLimiter(API_RATE[0], API_RATE[1], () => now.t);
  const badAuthLimiter = new RateLimiter(3, 1 / 6, () => now.t);
  const lookups: string[] = [];
  const auth = (authorization: string | null, need: "read" | "write" = "read", ip = "1.1.1.1") =>
    authenticateApiKey({
      authorization,
      ip,
      need,
      keyLimiter,
      badAuthLimiter,
      findByHash: async (h) => (lookups.push(h), byHash.get(h) ?? null),
    });
  return { auth, lookups, now };
}

describe("API keys", () => {
  it("generates random ostk_ keys and stores only a hash", () => {
    const a = generateApiKey();
    const b = generateApiKey();
    expect(a.token).toMatch(/^ostk_[0-9a-f]{48}$/);
    expect(a.token).not.toBe(b.token);
    expect(a.hash).toBe(hashApiKey(a.token));
    expect(a.hash).not.toContain(a.token.slice(5));
    expect(a.prefix).toBe(a.token.slice(0, 12));
  });

  it("is redacted from logs", () => {
    const { token } = generateApiKey();
    const out = redactSecrets(`failed with ${token} here`);
    expect(out).not.toContain(token);
    expect(out).toContain("ostk_");
  });

  it("parses only well-formed bearer keys", () => {
    const { token } = generateApiKey();
    expect(parseBearer(`Bearer ${token}`)).toBe(token);
    expect(parseBearer(`bearer ${token}`)).toBe(token);
    expect(parseBearer(token)).toBeNull();
    expect(parseBearer(`Bearer ${token}x`)).toBeNull();
    expect(parseBearer("Bearer sk-abc")).toBeNull();
    expect(parseBearer(null)).toBeNull();
  });

  it("write includes read; read is read-only", () => {
    expect(scopeAllows("READ", "read")).toBe(true);
    expect(scopeAllows("READ", "write")).toBe(false);
    expect(scopeAllows("WRITE", "read")).toBe(true);
    expect(scopeAllows("WRITE", "write")).toBe(true);
  });
});

describe("authenticateApiKey", () => {
  const read = generateApiKey().token;
  const write = generateApiKey().token;
  const revoked = generateApiKey().token;
  const records = [
    { id: "k_read", workspaceId: "w1", scope: "READ" as const, revokedAt: null, createdById: "u1", token: read },
    { id: "k_write", workspaceId: "w1", scope: "WRITE" as const, revokedAt: null, createdById: "u1", token: write },
    { id: "k_rev", workspaceId: "w1", scope: "WRITE" as const, revokedAt: new Date(0), createdById: "u1", token: revoked },
  ];

  it("accepts a valid key and returns its workspace", async () => {
    const { auth } = setup(records);
    const r = await auth(`Bearer ${read}`);
    expect(r).toMatchObject({ ok: true, key: { id: "k_read", workspaceId: "w1" } });
  });

  it("rejects missing, unknown and revoked keys with 401", async () => {
    const { auth, lookups } = setup(records);
    expect(await auth(null)).toMatchObject({ ok: false, status: 401 });
    expect(lookups).toHaveLength(0); // malformed keys never hit the database
    expect(await auth(`Bearer ${generateApiKey().token}`)).toMatchObject({ ok: false, status: 401, message: "Unknown API key." });
    expect(await auth(`Bearer ${revoked}`)).toMatchObject({ ok: false, status: 401, message: "This API key was revoked." });
  });

  it("enforces scopes: read keys can't write", async () => {
    const { auth } = setup(records);
    expect(await auth(`Bearer ${read}`, "write")).toMatchObject({ ok: false, status: 403, code: "forbidden" });
    expect(await auth(`Bearer ${write}`, "write")).toMatchObject({ ok: true });
  });

  it("rate-limits per key (60/minute) and refills", async () => {
    const { auth, now } = setup(records);
    for (let i = 0; i < 60; i++) expect((await auth(`Bearer ${write}`)).ok).toBe(true);
    const limited = await auth(`Bearer ${write}`);
    expect(limited).toMatchObject({ ok: false, status: 429, retryAfter: 1 });
    // Another key has its own bucket.
    expect((await auth(`Bearer ${read}`)).ok).toBe(true);
    now.t += 1000;
    expect((await auth(`Bearer ${write}`)).ok).toBe(true);
  });

  it("slows down guessing from one IP", async () => {
    const { auth } = setup(records);
    for (let i = 0; i < 3; i++) expect(await auth(`Bearer ${generateApiKey().token}`)).toMatchObject({ status: 401 });
    expect(await auth(`Bearer ${generateApiKey().token}`)).toMatchObject({ status: 429, code: "rate_limited" });
    expect(await auth(null, "read", "2.2.2.2")).toMatchObject({ status: 401 });
    // Valid keys aren't blocked by someone else's bad attempts from the same IP.
    expect((await auth(`Bearer ${read}`)).ok).toBe(true);
  });
});

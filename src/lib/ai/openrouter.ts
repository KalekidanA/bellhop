const BASE = "https://openrouter.ai";

export function openRouterAuthUrl(callbackUrl: string, codeChallenge: string) {
  const url = new URL("/auth", BASE);
  url.searchParams.set("callback_url", callbackUrl);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export async function exchangeOpenRouterCode(code: string, codeVerifier: string) {
  const res = await fetch(`${BASE}/api/v1/auth/keys`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, code_verifier: codeVerifier, code_challenge_method: "S256" }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`OpenRouter code exchange failed (${res.status}).`);
  const body = (await res.json()) as { key?: unknown };
  if (typeof body.key !== "string" || !body.key) throw new Error("OpenRouter returned no key.");
  return body.key;
}

export type OpenRouterKeyInfo = { usage: number; usageMonthly: number | null; limit: number | null };

export async function getOpenRouterKeyInfo(apiKey: string): Promise<OpenRouterKeyInfo> {
  const res = await fetch(`${BASE}/api/v1/key`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`OpenRouter key check failed (${res.status}).`);
  const { data } = (await res.json()) as { data?: Record<string, unknown> };
  const num = (v: unknown) => (typeof v === "number" ? v : null);
  return { usage: num(data?.usage) ?? 0, usageMonthly: num(data?.usage_monthly), limit: num(data?.limit) };
}

// Our own monthly cap, checked before AI calls. Cached briefly per key.
const capCache = new Map<string, { at: number; spent: number }>();

export async function openRouterMonthlySpend(apiKey: string, cacheId: string) {
  const hit = capCache.get(cacheId);
  if (hit && Date.now() - hit.at < 60_000) return hit.spent;
  const info = await getOpenRouterKeyInfo(apiKey);
  const spent = info.usageMonthly ?? info.usage;
  capCache.set(cacheId, { at: Date.now(), spent });
  return spent;
}

import { describe, expect, it } from "vitest";
import { detectProvider, redactError, redactSecrets } from "./keys";
import { isAllowedModel } from "./models";
import { openRouterAuthUrl } from "./openrouter";
import { parseSse } from "./provider";

describe("provider detection", () => {
  it("detects by prefix, most specific first", () => {
    expect(detectProvider("sk-or-v1-abc")).toBe("OPENROUTER");
    expect(detectProvider("sk-ant-api03-abc")).toBe("ANTHROPIC");
    expect(detectProvider("sk-proj-abc")).toBe("OPENAI");
    expect(detectProvider("hello")).toBeNull();
  });
});

describe("redaction", () => {
  it("never leaks more than the prefix of a key", () => {
    const key = "sk-or-v1-0123456789abcdef0123456789";
    const out = redactSecrets(`Bad key ${key} in request`);
    expect(out).not.toContain("0123456789abcdef");
    expect(out).toContain("[redacted]");
    expect(redactError(new Error(`401 for sk-ant-api03-SECRETSECRET`))).not.toContain("SECRETSECRET");
  });
});

describe("model allowlist", () => {
  it("limits Anthropic to known ids and sanity-checks free-form ids", () => {
    expect(isAllowedModel("ANTHROPIC", "claude-haiku-5-5")).toBe(true);
    expect(isAllowedModel("ANTHROPIC", "anything")).toBe(false);
    expect(isAllowedModel("OPENROUTER", "meta-llama/llama-3.3-70b-instruct:free")).toBe(true);
    expect(isAllowedModel("OPENAI", "gpt 4; drop")).toBe(false);
  });
});

describe("OpenRouter auth URL", () => {
  it("carries callback and S256 challenge", () => {
    const url = new URL(openRouterAuthUrl("https://app.test/cb?state=abc", "CHAL"));
    expect(url.origin + url.pathname).toBe("https://openrouter.ai/auth");
    expect(url.searchParams.get("callback_url")).toBe("https://app.test/cb?state=abc");
    expect(url.searchParams.get("code_challenge")).toBe("CHAL");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  });
});

describe("SSE parsing", () => {
  it("handles chunks split mid-line, comments and [DONE]", async () => {
    const parts = [': keep-alive\n\ndata: {"a":', '1}\n\ndata: {"a":2}\n', "\ndata: [DONE]\n\ndata: {\"a\":3}\n"];
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (const p of parts) c.enqueue(new TextEncoder().encode(p));
        c.close();
      },
    });
    const seen = [];
    for await (const chunk of parseSse(body)) seen.push(chunk.a);
    expect(seen).toEqual([1, 2]);
  });
});

describe("redactSecrets", () => {
  it("masks AI, Stripe and Resend keys", () => {
    const out = redactSecrets("a sk-or-v1-abcdef123456789 b sk_live_51Habcdefghijkl c whsec_abcdefghijklmnop d re_AbCdEfGh12345");
    expect(out).not.toMatch(/123456789|ghijkl|ijklmnop|12345/);
    expect(out).toContain("sk-or-v1-…[redacted]");
  });
  it("leaves normal text alone", () => expect(redactSecrets("re_check the sky-blue task")).toBe("re_check the sky-blue task"));
});

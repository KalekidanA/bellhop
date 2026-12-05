import { describe, expect, it } from "vitest";
import { redactSecrets } from "./keys";

describe("redactSecrets", () => {
  it("masks AI, Stripe and Resend keys", () => {
    const out = redactSecrets("a sk-or-v1-abcdef123456789 b sk_live_51Habcdefghijkl c whsec_abcdefghijklmnop d re_AbCdEfGh12345");
    expect(out).not.toMatch(/123456789|ghijkl|ijklmnop|12345/);
    expect(out).toContain("sk-or-v1-…[redacted]");
  });
  it("leaves normal text alone", () => expect(redactSecrets("re_check the sky-blue task")).toBe("re_check the sky-blue task"));
});

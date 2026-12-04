import { describe, expect, it } from "vitest";
import { codeChallengeS256, createCodeVerifier } from "./pkce";

describe("PKCE", () => {
  it("is the unpadded base64url SHA-256 of the verifier (checked via Web Crypto)", async () => {
    const verifier = createCodeVerifier();
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const expected = Buffer.from(digest).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(codeChallengeS256(verifier)).toBe(expected);
    expect(codeChallengeS256(verifier)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("creates unique base64url verifiers from 64 random bytes", () => {
    const a = createCodeVerifier();
    expect(a).toMatch(/^[A-Za-z0-9_-]{86}$/);
    expect(createCodeVerifier()).not.toBe(a);
  });
});

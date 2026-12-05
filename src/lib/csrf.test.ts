import { describe, expect, it } from "vitest";
import { isSameOriginRequest, type OriginCheck } from "./csrf";

const base: OriginCheck = {
  method: "POST",
  path: "/settings",
  origin: "https://bellhop.thalorlabs.app",
  secFetchSite: "same-origin",
  host: "bellhop.thalorlabs.app",
  forwardedHost: null,
  appOrigin: "https://bellhop.thalorlabs.app",
};
const ok = (o: Partial<OriginCheck>) => isSameOriginRequest({ ...base, ...o });

describe("isSameOriginRequest", () => {
  it("allows our own origin", () => expect(ok({})).toBe(true));
  it("lets safe methods through from anywhere", () => {
    expect(ok({ method: "GET", origin: "https://evil.test", secFetchSite: "cross-site" })).toBe(true);
    expect(ok({ method: "options", origin: "https://evil.test" })).toBe(true);
  });
  it("blocks other origins on mutations", () => {
    expect(ok({ origin: "https://evil.test", secFetchSite: "cross-site" })).toBe(false);
    expect(ok({ origin: "https://bellhop.thalorlabs.app.evil.test" })).toBe(false);
    expect(ok({ method: "DELETE", origin: "http://bellhop.thalorlabs.app:8080" })).toBe(false);
  });
  it("blocks Origin: null and garbage", () => {
    expect(ok({ origin: "null" })).toBe(false);
    expect(ok({ origin: "not a url" })).toBe(false);
  });
  it("accepts the host the request arrived on (proxies, preview URLs)", () => {
    expect(ok({ origin: "http://localhost:3000", host: "localhost:3000", appOrigin: "http://127.0.0.1:3000" })).toBe(true);
    expect(ok({ origin: "https://app.up.railway.app", host: "internal:8080", forwardedHost: "app.up.railway.app", appOrigin: "https://x.test" })).toBe(true);
    expect(ok({ origin: "https://internal:8080", host: "internal:8080", forwardedHost: "app.up.railway.app", appOrigin: "https://x.test" })).toBe(false);
  });
  it("falls back to Sec-Fetch-Site without Origin", () => {
    expect(ok({ origin: null, secFetchSite: "cross-site" })).toBe(false);
    expect(ok({ origin: null, secFetchSite: "same-site" })).toBe(false);
    expect(ok({ origin: null, secFetchSite: "same-origin" })).toBe(true);
    expect(ok({ origin: null, secFetchSite: null })).toBe(true);
  });
  it("exempts the widget API and the Stripe webhook only", () => {
    expect(ok({ path: "/api/public/widget/pk_1/messages", origin: "https://customer.test" })).toBe(true);
    expect(ok({ path: "/api/stripe/webhook", origin: null, secFetchSite: "cross-site" })).toBe(true);
    expect(ok({ path: "/api/stripe/webhook/x", origin: "https://evil.test" })).toBe(false);
    expect(ok({ path: "/api/inbox/stream", origin: "https://evil.test" })).toBe(false);
  });
});

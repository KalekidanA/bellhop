import { describe, expect, it } from "vitest";
import { productionEnvProblems } from "./env";

const good = {
  DATABASE_URL: "postgresql://x",
  APP_URL: "https://ostel.thalorlabs.app",
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  SESSION_SECRET: "s".repeat(64),
  RESEND_API_KEY: "re_x",
  STRIPE_SECRET_KEY: "sk_live_x",
  STRIPE_WEBHOOK_SECRET: "whsec_x",
  STRIPE_PRICE_PRO: "price_x",
  DEMO_WIDGET_KEY: "pk",
};

describe("productionEnvProblems", () => {
  it("passes a complete config", () => expect(productionEnvProblems(good)).toEqual({ errors: [], warnings: [] }));
  it.each([
    [{ APP_URL: undefined }, /APP_URL is not set/],
    [{ APP_URL: "http://localhost:3000" }, /public https/],
    [{ ENCRYPTION_KEY: "short" }, /ENCRYPTION_KEY/],
    [{ SESSION_SECRET: "short" }, /SESSION_SECRET/],
    [{ ALLOW_PRIVATE_CRAWL: "1" }, /ALLOW_PRIVATE_CRAWL/],
    [{ OSTEL_FAKE_STRIPE_URL: "http://127.0.0.1:4040" }, /OSTEL_FAKE_STRIPE_URL/],
  ])("rejects %o", (patch, msg) => expect(productionEnvProblems({ ...good, ...patch }).errors.join(" ")).toMatch(msg));
  it("only warns about optional services", () => {
    const r = productionEnvProblems({ ...good, RESEND_API_KEY: undefined, STRIPE_PRICE_PRO: undefined, DEMO_WIDGET_KEY: undefined });
    expect(r.errors).toEqual([]);
    expect(r.warnings).toHaveLength(3);
  });
});

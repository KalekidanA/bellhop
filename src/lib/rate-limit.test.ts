import { describe, expect, it } from "vitest";
import { clientIpFrom, RateLimiter } from "./rate-limit";

const clock = () => {
  let t = 1_000_000;
  return { now: () => t, tick: (ms: number) => (t += ms) };
};

describe("RateLimiter", () => {
  it("allows a burst up to capacity, then reports the wait", () => {
    const c = clock();
    const rl = new RateLimiter(3, 0.5, c.now);
    expect([rl.take("a"), rl.take("a"), rl.take("a")]).toEqual([0, 0, 0]);
    expect(rl.take("a")).toBe(2);
  });

  it("refills over time but never above capacity", () => {
    const c = clock();
    const rl = new RateLimiter(2, 1, c.now);
    rl.take("a");
    rl.take("a");
    c.tick(1000);
    expect(rl.take("a")).toBe(0);
    expect(rl.take("a")).toBe(1);
    c.tick(60_000);
    expect([rl.take("a"), rl.take("a"), rl.take("a")]).toEqual([0, 0, 1]);
  });

  it("denied attempts don't consume tokens", () => {
    const c = clock();
    const rl = new RateLimiter(1, 1, c.now);
    rl.take("a");
    for (let i = 0; i < 5; i++) rl.take("a");
    c.tick(1000);
    expect(rl.take("a")).toBe(0);
  });

  it("keys are independent", () => {
    const rl = new RateLimiter(1, 0.1, clock().now);
    expect(rl.take("ip:1")).toBe(0);
    expect(rl.take("ip:1")).toBe(10);
    expect(rl.take("ip:2")).toBe(0);
  });

  it("supports a cost above 1", () => {
    const rl = new RateLimiter(5, 1, clock().now);
    expect(rl.take("a", 4)).toBe(0);
    expect(rl.take("a", 4)).toBe(3);
  });

  it("bounds memory: prunes refilled buckets, then the oldest", () => {
    const c = clock();
    const rl = new RateLimiter(2, 1, c.now, 3);
    rl.take("a");
    rl.take("b");
    c.tick(5000);
    rl.take("c");
    rl.take("d");
    expect(rl.size).toBe(2);
    rl.take("e");
    rl.take("f");
    expect(rl.size).toBe(3);
    expect(rl.take("f")).toBe(0);
  });
});

describe("clientIpFrom", () => {
  const h = (o: Record<string, string>) => new Headers(o);
  it("prefers the trusted header, then x-real-ip, then the last forwarded hop", () => {
    expect(clientIpFrom(h({ "cf-connecting-ip": "1.1.1.1", "x-real-ip": "2.2.2.2" }), "CF-Connecting-IP")).toBe("1.1.1.1");
    expect(clientIpFrom(h({ "x-real-ip": "2.2.2.2", "x-forwarded-for": "9.9.9.9, 3.3.3.3" }), "")).toBe("2.2.2.2");
    expect(clientIpFrom(h({ "x-forwarded-for": "9.9.9.9, 3.3.3.3" }), undefined)).toBe("3.3.3.3");
    expect(clientIpFrom(h({}), undefined)).toBe("local");
  });
});

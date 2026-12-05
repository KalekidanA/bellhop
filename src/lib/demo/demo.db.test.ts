import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import type { ChatEvent, ProviderCredential } from "@/lib/ai/provider";
import type { Fetched } from "@/lib/knowledge/fetch";
import { demoSpentMicros, reserveDemoBudget } from "./budget";
import { DEMO, DEMO_BUSY, DEMO_POOL, demoBudgetMicros } from "./limits";
import { askDemo, startDemo } from "./session";

// Runs against the real database (skipped when none is configured). Sites and the AI are faked.
const hasDb = !!process.env.DATABASE_URL;
const DAY = "2001-01-01";
const NOW = new Date(`${DAY}T12:00:00Z`);
const cred: ProviderCredential = { provider: "OPENROUTER", apiKey: "test", chatModel: "openai/gpt-4o-mini", embedModel: null };

const page = (title: string, body: string) =>
  `<html><head><title>${title}</title></head><body><main><h1>${title}</h1><p>${body} ${"Friendly local service since 1999. ".repeat(8)}</p></main></body></html>`;
const site: Record<string, string> = {
  "https://bakery.example/": page("Rosa's Bakery", 'We bake sourdough daily. See <a href="/hours">hours</a> and <a href="/delivery">delivery</a>.'),
  "https://bakery.example/hours": page("Opening hours", "We are open 7am to 3pm, Tuesday to Sunday. Closed Mondays."),
  "https://bakery.example/delivery": page("Delivery", "We deliver within 5 miles for $4. Orders before 10am arrive the same day."),
};
const fetcher = async (url: string): Promise<Fetched> => {
  const body = site[url];
  return { url, status: body ? 200 : 404, contentType: body ? "text/html" : "text/plain", body: body ?? "" };
};
let calls = 0;
const fakeChat = (cost = 0.0002) =>
  async function* (): AsyncGenerator<ChatEvent> {
    calls++;
    yield { type: "text", text: "We open at 7am [1]. <confidence>0.9</confidence>" };
    yield { type: "done", model: "openai/gpt-4o-mini", promptTokens: 900, completionTokens: 20, costUsd: cost };
  };

const ask = (demoId: string, ip: string, question = "When do you open?", cost?: number) =>
  askDemo({ demoId, ip, question, now: NOW, credential: cred, chat: fakeChat(cost) as never, fetcher });

async function reset() {
  await db.demoSession.deleteMany({ where: { day: DAY } });
  await db.demoBudget.deleteMany({ where: { day: DAY } });
  await db.usageLedger.deleteMany({ where: { agencyId: DEMO_POOL, period: DAY } });
  delete process.env.DEMO_DAILY_BUDGET_USD;
}

describe.skipIf(!hasDb)("landing demo (database)", () => {
  beforeEach(reset);
  afterAll(reset);

  it("reads up to 5 pages, answers with citations, and allows 1 demo per IP per day", async () => {
    const first = await startDemo({ ip: "203.0.113.1", url: "bakery.example", now: NOW, fetcher });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.pages.length).toBeGreaterThan(0);
    expect(first.pages.length).toBeLessThanOrEqual(DEMO.maxPages);

    const answer = await ask(first.demoId, "203.0.113.1");
    expect(answer).toMatchObject({ ok: true, answer: "We open at 7am [1].", questionsLeft: 4 });
    if (answer.ok) expect(answer.citations[0]?.url).toMatch(/^https:\/\/bakery\.example/);

    // Same site again: today's demo comes back. Another site: refused.
    const again = await startDemo({ ip: "203.0.113.1", url: "https://bakery.example/", now: NOW, fetcher });
    expect(again).toMatchObject({ ok: true, demoId: first.demoId, questionsLeft: 4 });
    expect(await startDemo({ ip: "203.0.113.1", url: "other.example", now: NOW, fetcher })).toMatchObject({ ok: false, code: "limit" });
    // A different visitor is fine; the next day is fine.
    expect((await startDemo({ ip: "203.0.113.2", url: "bakery.example", now: NOW, fetcher })).ok).toBe(true);
    const tomorrow = new Date(NOW.getTime() + 864e5);
    const next = await startDemo({ ip: "203.0.113.1", url: "other.example", now: tomorrow, fetcher });
    expect(next).toMatchObject({ ok: false, code: "crawl" }); // other.example has no pages; that doesn't use up the day
    await db.demoSession.deleteMany({ where: { day: "2001-01-02" } });
  });

  it("a site we can't read doesn't use up the day's demo", async () => {
    expect(await startDemo({ ip: "203.0.113.3", url: "nothing.example", now: NOW, fetcher })).toMatchObject({ ok: false, code: "crawl" });
    expect((await startDemo({ ip: "203.0.113.3", url: "bakery.example", now: NOW, fetcher })).ok).toBe(true);
  });

  it("stops at exactly 5 questions, and only the demo's own visitor can ask", async () => {
    const d = await startDemo({ ip: "203.0.113.4", url: "bakery.example", now: NOW, fetcher });
    if (!d.ok) throw new Error(d.message);
    expect(await ask(d.demoId, "198.51.100.9")).toMatchObject({ ok: false, code: "not_found" });
    const results = await Promise.all(Array.from({ length: 8 }, () => ask(d.demoId, "203.0.113.4")));
    expect(results.filter((r) => r.ok)).toHaveLength(DEMO.questions);
    expect(results.filter((r) => !r.ok && r.code === "limit")).toHaveLength(8 - DEMO.questions);
    expect((await db.demoSession.findUniqueOrThrow({ where: { id: d.demoId } })).questions).toBe(DEMO.questions);
  });

  it("caps output at 500 tokens and meters real cost in the UsageLedger", async () => {
    let maxTokens = 0;
    const d = await startDemo({ ip: "203.0.113.5", url: "bakery.example", now: NOW, fetcher });
    if (!d.ok) throw new Error(d.message);
    const r = await askDemo({
      demoId: d.demoId,
      ip: "203.0.113.5",
      question: "Do you deliver?",
      now: NOW,
      credential: cred,
      fetcher,
      chat: ((_c: ProviderCredential, req: { maxTokens?: number }) => {
        maxTokens = req.maxTokens ?? 0;
        return fakeChat(0.00031)();
      }) as never,
    });
    expect(r.ok).toBe(true);
    expect(maxTokens).toBe(500);
    expect(await demoSpentMicros(DAY)).toBe(310);
    const ledger = await db.usageLedger.findMany({ where: { agencyId: DEMO_POOL, period: DAY } });
    expect(ledger).toEqual([expect.objectContaining({ kind: "DEMO_AI", costMicros: 310 })]);
  });

  it("shows 'Demo is busy' once the daily budget is used, without calling the AI or using a question", async () => {
    process.env.DEMO_DAILY_BUDGET_USD = "0.001"; // 1,000 µ$: less than one worst-case reply
    const d = await startDemo({ ip: "203.0.113.6", url: "bakery.example", now: NOW, fetcher });
    if (!d.ok) throw new Error(d.message);
    calls = 0;
    expect(await ask(d.demoId, "203.0.113.6")).toEqual({ ok: false, code: "busy", message: DEMO_BUSY });
    expect(calls).toBe(0);
    expect((await db.demoSession.findUniqueOrThrow({ where: { id: d.demoId } })).questions).toBe(0);
    expect(await demoSpentMicros(DAY)).toBe(0);
  });

  it("never reserves past the daily cap under concurrency", async () => {
    const cap = 100_000;
    const results = await Promise.all(Array.from({ length: 40 }, () => reserveDemoBudget({ day: DAY, micros: 7_000, capMicros: cap })));
    expect(results.filter(Boolean)).toHaveLength(Math.floor(cap / 7_000));
    expect(await demoSpentMicros(DAY)).toBeLessThanOrEqual(cap);
  });

  it("defaults the budget to $1.00", () => {
    expect(demoBudgetMicros(undefined)).toBe(1_000_000);
    expect(demoBudgetMicros("")).toBe(1_000_000);
    expect(demoBudgetMicros("2.50")).toBe(2_500_000);
    expect(demoBudgetMicros("nope")).toBe(1_000_000);
  });
});

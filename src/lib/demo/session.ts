import { db } from "@/lib/db";
import { sha256 } from "@/lib/tokens";
import { redactError } from "@/lib/ai/keys";
import { AiProviderError, chat as providerChat, type ProviderCredential } from "@/lib/ai/provider";
import { platformAiConfigured, platformCredential, platformExtraBody } from "@/lib/agency/context";
import { trimForPlatform, worstCaseCostMicros } from "@/lib/agency/quota";
import { buildSystemPrompt, type Citation } from "@/lib/answer/prompt";
import { consumeAnswer } from "@/lib/answer/stream";
import { chunkText } from "@/lib/knowledge/chunk";
import { crawlSite, normalizeUrl } from "@/lib/knowledge/crawl";
import type { Fetched } from "@/lib/knowledge/fetch";
import { retrieveWith, type RetrievedChunk } from "@/lib/knowledge/rank";
import { reserveDemoBudget, settleDemoBudget } from "./budget";
import { DEMO, DEMO_BUSY, demoBudgetMicros, usdToMicros, utcDay } from "./limits";
import { memoryStore } from "./memory-store";

type Cached = { url: string; chunks: RetrievedChunk[]; pages: { url: string; title: string }[]; at: number };
const TTL_MS = 3 * 60 * 60_000;
const MAX_CACHED = 300;
const g = globalThis as unknown as { ostelDemoCache?: Map<string, Cached> };
const cache = (g.ostelDemoCache ??= new Map());

export type DemoFail = { ok: false; code: "invalid" | "limit" | "crawl" | "busy" | "not_found" | "error"; message: string };
export type DemoStart = { ok: true; demoId: string; url: string; pages: { url: string; title: string }[]; questionsLeft: number } | DemoFail;
export type DemoAnswer = { ok: true; answer: string; citations: Citation[]; questionsLeft: number } | DemoFail;

const fail = (code: DemoFail["code"], message: string): DemoFail => ({ ok: false, code, message });
const ipHash = (ip: string) => sha256(`${process.env.SESSION_SECRET ?? ""}:demo:${ip}`);
const LIMIT_MSG = "You've already tried the demo today. Sign up free to try Ostel on your whole site.";

export function demoUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s || s.length > 500) return null;
  const url = normalizeUrl(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  if (!url) return null;
  const host = new URL(url).hostname;
  return host.includes(".") || process.env.ALLOW_PRIVATE_CRAWL === "1" ? url : null;
}

/** Reads up to 5 pages and keeps their chunks in memory only. */
async function load(demoId: string, url: string, fetcher?: (u: string) => Promise<Fetched>): Promise<Cached> {
  const hit = cache.get(demoId);
  if (hit && Date.now() - hit.at < TTL_MS) return hit;
  const { pages } = await crawlSite(url, { maxPages: DEMO.maxPages, fetcher });
  const chunks: RetrievedChunk[] = [];
  pages.forEach((p, i) =>
    chunkText(p.text).forEach((c) =>
      chunks.push({ id: `${i}:${c.position}`, sourceId: String(i), url: p.url, heading: c.heading, content: c.content, tokenCount: c.tokenCount }),
    ),
  );
  const entry = { url, chunks, pages: pages.map((p) => ({ url: p.url, title: p.title })), at: Date.now() };
  for (const [k, v] of cache) if (cache.size >= MAX_CACHED || Date.now() - v.at >= TTL_MS) cache.delete(k);
  cache.set(demoId, entry);
  return entry;
}

/** 1 demo per IP per UTC day (a DB unique key). Coming back with the same site reuses today's demo. */
export async function startDemo(o: { ip: string; url: string; now?: Date; fetcher?: (u: string) => Promise<Fetched> }): Promise<DemoStart> {
  const url = demoUrl(o.url);
  if (!url) return fail("invalid", "Enter your website address, like yourbusiness.com.");
  const hash = ipHash(o.ip);
  const day = utcDay(o.now ?? new Date());
  let session = await db.demoSession.findUnique({ where: { ipHash_day: { ipHash: hash, day } } });
  let created = false;
  if (session && session.url !== url) return fail("limit", LIMIT_MSG);
  if (!session) {
    try {
      session = await db.demoSession.create({ data: { ipHash: hash, day, url } });
      created = true;
    } catch {
      return fail("limit", LIMIT_MSG);
    }
  }
  try {
    const loaded = await load(session.id, url, o.fetcher);
    return { ok: true, demoId: session.id, url, pages: loaded.pages, questionsLeft: Math.max(0, DEMO.questions - session.questions) };
  } catch (err) {
    // A site we couldn't read doesn't use up today's demo.
    if (created) await db.demoSession.delete({ where: { id: session.id } }).catch(() => {});
    console.warn("[demo] crawl failed:", redactError(err));
    return fail("crawl", "We couldn't read that website. Check the address and try again.");
  }
}

const giveBack = (id: string) => db.demoSession.updateMany({ where: { id, questions: { gt: 0 } }, data: { questions: { decrement: 1 } } });

/** One demo answer: 5 questions per demo, 500 output tokens, never past the global daily budget. */
export async function askDemo(o: {
  demoId: string;
  ip: string;
  question: string;
  now?: Date;
  credential?: ProviderCredential;
  chat?: typeof providerChat;
  fetcher?: (u: string) => Promise<Fetched>;
}): Promise<DemoAnswer> {
  const question = o.question.trim().slice(0, DEMO.maxQuestionChars);
  if (!question) return fail("invalid", "Type a question.");
  const session = await db.demoSession.findUnique({ where: { id: o.demoId } });
  if (!session || session.ipHash !== ipHash(o.ip)) return fail("not_found", "This demo has ended. Start a new one above.");

  const { count } = await db.demoSession.updateMany({ where: { id: session.id, questions: { lt: DEMO.questions } }, data: { questions: { increment: 1 } } });
  if (!count) return fail("limit", "That's all 5 demo questions. Sign up free to keep going on your own site.");
  const left = DEMO.questions - session.questions - 1;

  const cred = o.credential ?? (platformAiConfigured() ? platformCredential() : null);
  if (!cred) {
    await giveBack(session.id);
    return fail("busy", DEMO_BUSY);
  }

  let site: Cached;
  try {
    site = await load(session.id, session.url, o.fetcher);
  } catch {
    await giveBack(session.id);
    return fail("crawl", "We couldn't read that website again. Try starting the demo once more.");
  }
  const { chunks: found } = await retrieveWith(memoryStore(site.chunks), question, undefined, { searchOnly: true });
  const fitted = trimForPlatform({
    system: (c) =>
      buildSystemPrompt({
        botName: "Ostel",
        chunks: c,
        widgetPrompt: "This is a short demo on the visitor's own website. If the pages don't cover it, say so in one friendly sentence.",
      }),
    chunks: found,
    messages: [{ role: "user", content: question }],
  });
  const reserve = worstCaseCostMicros(fitted.promptBytes, DEMO.maxOutputTokens);
  const day = utcDay(o.now ?? new Date());
  const reservation = await reserveDemoBudget({ day, micros: reserve, capMicros: demoBudgetMicros() });
  if (!reservation) {
    await giveBack(session.id);
    return fail("busy", DEMO_BUSY);
  }

  const chat = o.chat ?? providerChat;
  try {
    const events = chat(cred, {
      system: fitted.system,
      messages: fitted.messages,
      maxTokens: DEMO.maxOutputTokens,
      signal: AbortSignal.timeout(60_000),
      extraBody: platformExtraBody(),
    });
    const result = await consumeAnswer(events, fitted.chunks, () => {});
    await settleDemoBudget({ day, ledgerId: reservation.ledgerId, reservedMicros: reserve, actualMicros: result.costUsd != null ? usdToMicros(result.costUsd) : null });
    if (!result.text) {
      await giveBack(session.id);
      return fail("error", "The demo couldn't answer just now. Please try again.");
    }
    return { ok: true, answer: result.text, citations: result.citations, questionsLeft: left };
  } catch (err) {
    // An HTTP error before streaming generated nothing (no charge); otherwise keep the reservation.
    await settleDemoBudget({ day, ledgerId: reservation.ledgerId, reservedMicros: reserve, actualMicros: err instanceof AiProviderError && err.status ? 0 : null });
    await giveBack(session.id);
    console.warn("[demo] answer failed:", redactError(err));
    return fail("error", "The demo couldn't answer just now. Please try again.");
  }
}

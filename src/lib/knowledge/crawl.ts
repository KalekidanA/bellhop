import { extractHtml } from "./extract";
import { FetchError, safeFetch, type Fetched } from "./fetch";
import { parseRobots, type Robots } from "./robots";

export type Page = { url: string; title: string; text: string };
export type CrawlResult = { pages: Page[]; truncated: boolean; usedSitemap: boolean };
export type CrawlOptions = {
  maxPages: number;
  concurrency?: number;
  onProgress?: (pagesDone: number) => void | Promise<void>;
  fetcher?: (url: string) => Promise<Fetched>;
};

/** Absolute ceiling per crawl, even on Pro. */
export const HARD_PAGE_CAP = 1000;
const SKIP_EXT = /\.(pdf|png|jpe?g|gif|webp|svg|ico|css|js|mjs|json|xml|zip|gz|mp4|mp3|woff2?|ttf|txt)$/i;
const MAX_SITEMAPS = 10;

export function normalizeUrl(href: string): string | null {
  try {
    const u = new URL(href);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^utm_|^(fbclid|gclid)$/i.test(k)) u.searchParams.delete(k);
    return u.href;
  } catch {
    return null;
  }
}

const isHtml = (f: Fetched) => f.status === 200 && /html/i.test(f.contentType || "text/html");

export async function fetchPage(url: string, fetcher: (u: string) => Promise<Fetched> = safeFetch): Promise<Page> {
  const res = await fetcher(url);
  if (res.status !== 200) throw new FetchError(`${url} returned ${res.status}.`);
  if (!isHtml(res)) throw new FetchError(`${url} isn't an HTML page.`);
  const { title, text } = extractHtml(res.body, res.url);
  return { url: normalizeUrl(res.url) ?? res.url, title, text };
}

async function loadRobots(origin: string, fetcher: (u: string) => Promise<Fetched>): Promise<Robots> {
  const res = await fetcher(`${origin}/robots.txt`).catch(() => null);
  return parseRobots(res && res.status === 200 ? res.body : "");
}

const locs = (xml: string) => [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) => m[1]!.replace(/&amp;/g, "&"));

async function sitemapUrls(origin: string, robots: Robots, fetcher: (u: string) => Promise<Fetched>, limit: number) {
  const queue = [...new Set([...robots.sitemaps, `${origin}/sitemap.xml`])].filter((s) => s.startsWith(origin));
  const seen = new Set<string>();
  const urls: string[] = [];
  while (queue.length && seen.size < MAX_SITEMAPS && urls.length < limit) {
    const sm = queue.shift()!;
    if (seen.has(sm)) continue;
    seen.add(sm);
    const res = await fetcher(sm).catch(() => null);
    if (!res || res.status !== 200) continue;
    if (/<sitemapindex/i.test(res.body)) queue.push(...locs(res.body).filter((s) => s.startsWith(origin)));
    else urls.push(...locs(res.body));
  }
  return urls;
}

/**
 * Same-origin crawl: sitemap.xml first, link discovery as the fallback, robots.txt respected.
 * Stops once `maxPages` pages with text are collected.
 */
export async function crawlSite(startUrl: string, opts: CrawlOptions): Promise<CrawlResult> {
  const fetcher = opts.fetcher ?? safeFetch;
  const start = normalizeUrl(startUrl);
  if (!start) throw new FetchError("Enter a valid http(s) URL.");
  const origin = new URL(start).origin;
  const maxPages = Math.min(opts.maxPages, HARD_PAGE_CAP);
  const robots = await loadRobots(origin, fetcher);

  const allowed = (u: string) => {
    const url = new URL(u);
    return url.origin === origin && !SKIP_EXT.test(url.pathname) && robots.isAllowed(url.pathname + url.search);
  };
  const fromSitemap = (await sitemapUrls(origin, robots, fetcher, maxPages * 3))
    .map(normalizeUrl)
    .filter((u): u is string => !!u && allowed(u));
  const usedSitemap = fromSitemap.length > 0;

  const queue: string[] = [];
  const queued = new Set<string>();
  const enqueue = (u: string | null) => {
    if (u && !queued.has(u) && allowed(u)) {
      queued.add(u);
      queue.push(u);
    }
  };
  enqueue(start);
  fromSitemap.forEach(enqueue);

  const pages: Page[] = [];
  const done = new Set<string>();
  let fetches = 0;
  const maxFetches = maxPages * 3 + 20;
  let truncated = false;

  const worker = async () => {
    while (pages.length < maxPages && fetches < maxFetches) {
      const url = queue.shift();
      if (!url) return;
      fetches++;
      const res = await fetcher(url).catch(() => null);
      if (!res || !isHtml(res)) continue;
      const finalUrl = normalizeUrl(res.url) ?? url;
      if (new URL(finalUrl).origin !== origin || done.has(finalUrl)) continue;
      done.add(finalUrl);
      const page = extractHtml(res.body, finalUrl);
      if (!usedSitemap) page.links.forEach((l) => enqueue(normalizeUrl(l)));
      if (!page.text) continue;
      if (pages.length >= maxPages) {
        truncated = true;
        return;
      }
      pages.push({ url: finalUrl, title: page.title, text: page.text });
      await opts.onProgress?.(pages.length);
    }
    if (queue.length) truncated = true;
  };

  // Workers idle out when the queue is momentarily empty; re-launch while link discovery keeps adding pages.
  while (queue.length && pages.length < maxPages && fetches < maxFetches) {
    await Promise.all(Array.from({ length: opts.concurrency ?? 4 }, worker));
  }
  if (queue.length && pages.length >= maxPages) truncated = true;
  if (!pages.length) throw new FetchError(`No readable pages found at ${start}.`);
  return { pages, truncated, usedSitemap };
}

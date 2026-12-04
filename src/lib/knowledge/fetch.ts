import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export const USER_AGENT = "BellhopBot/1.0 (+https://bellhop.thalorlabs.app)";
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;

export class FetchError extends Error {}

function isPrivateIp(ip: string) {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v.startsWith("::ffff:")) return isPrivateIp(v.slice(7));
    return v === "::1" || v === "::" || /^f[cd]/.test(v) || /^fe[89ab]/.test(v);
  }
  const [a = 0, b = 0] = ip.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
  );
}

// Blocks crawling internal addresses (SSRF). ALLOW_PRIVATE_CRAWL=1 is for local tests only.
export async function assertPublicHost(url: URL) {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new FetchError("Only http(s) URLs can be crawled.");
  if (process.env.ALLOW_PRIVATE_CRAWL === "1") return;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addrs = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addrs.length) throw new FetchError(`Couldn't resolve ${url.hostname}.`);
  if (addrs.some(isPrivateIp)) throw new FetchError(`${url.hostname} points to a private address.`);
}

export type Fetched = { url: string; status: number; contentType: string; body: string };

/** GET with a 10s timeout, a size cap and redirects re-checked hop by hop. */
export async function safeFetch(input: string, timeoutMs = 10_000): Promise<Fetched> {
  let url = new URL(input);
  const signal = AbortSignal.timeout(timeoutMs);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicHost(url);
    const res = await fetch(url, {
      redirect: "manual",
      signal,
      headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.5" },
    }).catch((e: unknown) => {
      throw new FetchError(e instanceof Error && e.name === "TimeoutError" ? `Timed out fetching ${url.href}.` : `Couldn't reach ${url.href}.`);
    });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      url = new URL(location, url);
      continue;
    }
    return { url: url.href, status: res.status, contentType: res.headers.get("content-type") ?? "", body: await readCapped(res) };
  }
  throw new FetchError(`Too many redirects from ${input}.`);
}

async function readCapped(res: Response) {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      break;
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

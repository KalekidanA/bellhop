import { lookup, type LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";

export const USER_AGENT = "OstelBot/1.0 (+https://ostel.thalorlabs.app)";
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;

export class FetchError extends Error {}

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) {
  blocked.addSubnet(net, bits, "ipv6");
}

/** Loopback, private, link-local, CGNAT, multicast/reserved, and IPv6 forms that embed IPv4 (mapped, NAT64, 6to4). */
export function isPrivateIp(ip: string) {
  const family = isIP(ip);
  if (!family) return true;
  return blocked.check(ip, family === 6 ? "ipv6" : "ipv4");
}

const allowPrivate = () => process.env.ALLOW_PRIVATE_CRAWL === "1";
const bareHost = (url: URL) => url.hostname.replace(/^\[|\]$/g, "");

// Blocks crawling internal addresses (SSRF). ALLOW_PRIVATE_CRAWL=1 is for local tests only.
// Validation only: connections go through pinnedRequest, which re-checks the address it actually dials.
export async function assertPublicHost(url: URL) {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new FetchError("Only http(s) URLs can be crawled.");
  if (allowPrivate()) return;
  const host = bareHost(url);
  const addrs = isIP(host) ? [host] : (await lookupAll(host).catch(() => [])).map((a) => a.address);
  if (!addrs.length) throw new FetchError(`Couldn't resolve ${url.hostname}.`);
  if (addrs.some(isPrivateIp)) throw new FetchError(`${url.hostname} points to a private address.`);
}

const lookupAll = (host: string) =>
  new Promise<LookupAddress[]>((resolve, reject) => lookup(host, { all: true }, (err, addrs) => (err ? reject(err) : resolve(addrs))));

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** DNS lookup that refuses private answers, so the address checked is the address connected to (no DNS rebinding). */
function guardedLookup(hostname: string, options: { all?: boolean }, cb: LookupCb) {
  lookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return cb(err, []);
    if (!addrs.length) return cb(new FetchError(`Couldn't resolve ${hostname}.`), []);
    if (!allowPrivate() && addrs.some((a) => isPrivateIp(a.address))) return cb(new FetchError(`${hostname} points to a private address.`), []);
    if (options.all) cb(null, addrs);
    else cb(null, addrs[0]!.address, addrs[0]!.family);
  });
}

export type PinnedResponse = { status: number; headers: IncomingHttpHeaders; body: IncomingMessage };

/** One HTTP(S) request with no redirect following, whose connection is pinned to a vetted public address. */
export function pinnedRequest(url: URL, opts: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array; signal?: AbortSignal } = {}) {
  return new Promise<PinnedResponse>((resolve, reject) => {
    if (url.protocol !== "http:" && url.protocol !== "https:") return reject(new FetchError("Only http(s) URLs are allowed."));
    const host = bareHost(url);
    if (isIP(host) && !allowPrivate() && isPrivateIp(host)) return reject(new FetchError(`${url.hostname} points to a private address.`));
    const req = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, {
      method: opts.method ?? "GET",
      headers: { ...opts.headers, ...(opts.body !== undefined ? { "content-length": String(Buffer.byteLength(opts.body)) } : {}) },
      signal: opts.signal,
      lookup: guardedLookup as never,
    });
    req.on("response", (res) => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: res }));
    req.on("error", reject);
    req.end(opts.body);
  });
}

/** `fetch`-shaped wrapper over pinnedRequest (status only, body discarded) for code that takes a fetch implementation. */
export const pinnedPost: typeof fetch = async (input, init) => {
  const res = await pinnedRequest(new URL(String(input)), {
    method: init?.method ?? "POST",
    headers: init?.headers as Record<string, string> | undefined,
    body: init?.body as string | Uint8Array | undefined,
    signal: init?.signal ?? undefined,
  });
  res.body.resume();
  return new Response(null, { status: res.status });
};

export type Fetched = { url: string; status: number; contentType: string; body: string };

/** GET with a 10s timeout, a size cap and redirects re-checked hop by hop. */
export async function safeFetch(input: string, timeoutMs = 10_000): Promise<Fetched> {
  let url = new URL(input);
  const signal = AbortSignal.timeout(timeoutMs);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new FetchError("Only http(s) URLs can be crawled.");
    const res = await pinnedRequest(url, {
      signal,
      headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.5" },
    }).catch((e: unknown) => {
      if (e instanceof FetchError) throw e;
      throw new FetchError(signal.aborted ? `Timed out fetching ${url.href}.` : `Couldn't reach ${url.href}.`);
    });
    const location = res.headers.location;
    if (res.status >= 300 && res.status < 400 && location) {
      res.body.destroy();
      url = new URL(location, url);
      continue;
    }
    const body = await readCapped(res.body).catch(() => {
      throw new FetchError(signal.aborted ? `Timed out fetching ${url.href}.` : `Couldn't read ${url.href}.`);
    });
    return { url: url.href, status: res.status, contentType: res.headers["content-type"] ?? "", body };
  }
  throw new FetchError(`Too many redirects from ${input}.`);
}

async function readCapped(body: IncomingMessage) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of body as AsyncIterable<Buffer>) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) {
      body.destroy();
      break;
    }
    parts.push(chunk);
  }
  return Buffer.concat(parts).toString("utf8");
}

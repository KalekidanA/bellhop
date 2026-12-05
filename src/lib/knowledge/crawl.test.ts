import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crawlSite, fetchPage } from "./crawl";
import { isPrivateIp, pinnedRequest, safeFetch } from "./fetch";

const para = (topic: string) =>
  `<p>${`This page explains ${topic} in detail so that the reader understands it well. `.repeat(6)}</p>`;
const page = (title: string, body: string, links: string[] = []) =>
  `<!doctype html><html><head><title>${title}</title></head><body>
  <nav><a href="/">Home</a>${links.map((l) => `<a href="${l}">${l}</a>`).join("")}</nav>
  <main><article><h1>${title}</h1>${body}</article></main>
  <footer>Copyright footer text that should be stripped</footer></body></html>`;

function site(withSitemap: boolean) {
  const pages: Record<string, string> = {
    "/": page("Home", para("the coffee shop"), ["/menu", "/hours", "/secret", "/redirect", "/broken"]),
    "/menu": page("Menu", `<h2>Drinks</h2>${para("espresso drinks")}<h2>Food</h2>${para("pastries")}`, ["/about"]),
    "/hours": page("Hours", para("opening hours")),
    "/about": page("About", para("our story")),
    "/secret": page("Secret", para("private things")),
  };
  return createServer((req, res) => {
    const path = req.url ?? "/";
    if (path === "/robots.txt") return res.end("User-agent: *\nDisallow: /secret\n");
    if (path === "/sitemap.xml" && withSitemap)
      return res.end(`<?xml version="1.0"?><urlset><url><loc>${base(server)}/hours</loc></url><url><loc>${base(server)}/secret</loc></url></urlset>`);
    if (path === "/redirect") {
      res.writeHead(301, { location: "/about" });
      return res.end();
    }
    const html = pages[path];
    if (!html) {
      res.writeHead(404);
      return res.end("nope");
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
}

let server: Server;
let plain: Server;
const base = (s: Server) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
const listen = (s: Server) => new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));

beforeAll(async () => {
  process.env.ALLOW_PRIVATE_CRAWL = "1";
  server = site(true);
  plain = site(false);
  await Promise.all([listen(server), listen(plain)]);
});
afterAll(() => {
  delete process.env.ALLOW_PRIVATE_CRAWL;
  server.close();
  plain.close();
});

describe("crawlSite", () => {
  it("uses sitemap.xml first and respects robots.txt", async () => {
    const r = await crawlSite(`${base(server)}/`, { maxPages: 20 });
    expect(r.usedSitemap).toBe(true);
    expect(r.pages.map((p) => new URL(p.url).pathname).sort()).toEqual(["/", "/hours"]);
  });

  it("falls back to same-origin link discovery, follows redirects, skips disallowed and 404s", async () => {
    const r = await crawlSite(`${base(plain)}/`, { maxPages: 20 });
    expect(r.usedSitemap).toBe(false);
    expect(r.pages.map((p) => new URL(p.url).pathname).sort()).toEqual(["/", "/about", "/hours", "/menu"]);
    expect(r.truncated).toBe(false);
  });

  it("stops at the page cap", async () => {
    const r = await crawlSite(`${base(plain)}/`, { maxPages: 2 });
    expect(r.pages).toHaveLength(2);
    expect(r.truncated).toBe(true);
  });

  it("extracts headings and strips nav/footer", async () => {
    const p = await fetchPage(`${base(plain)}/menu`);
    expect(p.title).toBe("Menu");
    expect(p.text).toMatch(/^# Menu/);
    expect(p.text).toContain("## Drinks");
    expect(p.text).toContain("espresso drinks");
    expect(p.text).not.toContain("Copyright footer");
  });
});

describe("safeFetch", () => {
  it("blocks private addresses unless allowed", async () => {
    delete process.env.ALLOW_PRIVATE_CRAWL;
    await expect(safeFetch(`${base(plain)}/`)).rejects.toThrow(/private address/);
    await expect(safeFetch("file:///etc/passwd")).rejects.toThrow(/http/);
    process.env.ALLOW_PRIVATE_CRAWL = "1";
  });

  it("checks the address it connects to (names resolving to private IPs, literal IPv6 forms)", async () => {
    delete process.env.ALLOW_PRIVATE_CRAWL;
    const port = (plain.address() as AddressInfo).port;
    await expect(safeFetch(`http://localhost:${port}/`)).rejects.toThrow(/private address/);
    await expect(pinnedRequest(new URL(`http://localhost:${port}/`), { method: "POST", body: "{}" })).rejects.toThrow(/private address/);
    await expect(safeFetch(`http://[::ffff:7f00:1]:${port}/`)).rejects.toThrow(/private address/);
    process.env.ALLOW_PRIVATE_CRAWL = "1";
    expect((await safeFetch(`http://localhost:${port}/menu`)).status).toBe(200);
  });
});

describe("isPrivateIp", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "198.18.0.1",
    "::1", "::", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "::7f00:1", "64:ff9b::7f00:1", "2002:7f00:1::", "fd00::1", "fe80::1", "not-an-ip"])(
    "blocks %s", (ip) => expect(isPrivateIp(ip)).toBe(true));
  it.each(["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700::1111", "::ffff:8.8.8.8"])("allows %s", (ip) => expect(isPrivateIp(ip)).toBe(false));
});

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { crawlSite, fetchPage } from "./crawl";
import { safeFetch } from "./fetch";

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
});

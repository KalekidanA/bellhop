import { describe, expect, it } from "vitest";
import { parseRobots } from "./robots";

describe("parseRobots", () => {
  const txt = `
User-agent: *
Disallow: /admin
Allow: /admin/help
Disallow: /*.pdf$

User-agent: BellhopBot
User-agent: other
Disallow: /private

Sitemap: https://ex.com/sitemap.xml
`;
  it("uses our own group when present", () => {
    const r = parseRobots(txt);
    expect(r.isAllowed("/private/x")).toBe(false);
    expect(r.isAllowed("/admin")).toBe(true);
    expect(r.sitemaps).toEqual(["https://ex.com/sitemap.xml"]);
  });
  it("falls back to *, longest match wins, $ anchors", () => {
    const r = parseRobots(txt, "somebot");
    expect(r.isAllowed("/admin/users")).toBe(false);
    expect(r.isAllowed("/admin/help/faq")).toBe(true);
    expect(r.isAllowed("/docs/a.pdf")).toBe(false);
    expect(r.isAllowed("/docs/a.pdf?x=1")).toBe(true);
    expect(r.isAllowed("/")).toBe(true);
  });
  it("empty Disallow allows everything", () => {
    expect(parseRobots("User-agent: *\nDisallow:").isAllowed("/x")).toBe(true);
  });
});

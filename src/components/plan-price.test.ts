import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlanPrice } from "./plan-price";

const html = (props: Parameters<typeof PlanPrice>[0]) => renderToStaticMarkup(createElement(PlanPrice, props));

describe("PlanPrice", () => {
  it("strikes the regular price through beside the founding price while spots remain", () => {
    const out = html({ plan: "PRO", founding: true, spots: { left: 37, limit: 100 } });
    expect(out).toContain('<s class="text-lg text-stone">$29</s>');
    expect(out).toContain("$21");
    expect(out).toContain("founding price, 37 of 100 spots left");
    expect(html({ plan: "BUSINESS", founding: true, spots: { left: 1, limit: 100 } })).toMatch(/<s[^>]*>\$89<\/s>.*\$72/);
    expect(html({ plan: "AGENCY", founding: true, spots: { left: 1, limit: 100 } })).toMatch(/<s[^>]*>\$249<\/s>.*\$199/);
  });
  it("sold out: only the regular price, no strikethrough", () => {
    for (const plan of ["PRO", "BUSINESS", "AGENCY"] as const) {
      const out = html({ plan, founding: false, spots: null });
      expect(out).not.toMatch(/<s[ >]/);
      expect(out).not.toContain("founding");
    }
    expect(html({ plan: "PRO", founding: false })).toContain("$29");
  });
  it("an existing founding member sees their locked price without a spots line", () => {
    const out = html({ plan: "BUSINESS", founding: true });
    expect(out).toMatch(/<s[ >]/);
    expect(out).toContain("locked while you stay subscribed");
    expect(out).not.toContain("spots left");
  });
});

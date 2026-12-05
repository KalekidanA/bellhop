import { describe, expect, it } from "vitest";
import { bareAddress, resolveBrand, senderFor, widgetBranding } from "./brand";

const ws = (plan: "FREE" | "PRO" | "AGENCY", o: Record<string, string | null> = {}) => ({
  plan,
  name: "Acme Dental",
  brandName: null,
  brandLogoUrl: null,
  brandColor: null,
  ...o,
});
const agency = { name: "Pixel Agency", brandName: "Pixel", brandLogoUrl: "https://pixel.test/logo.png", brandColor: "#112233" };

describe("white-label", () => {
  it("off for Free and Pro: Ostel brand, badge rules unchanged", () => {
    for (const plan of ["FREE", "PRO"] as const) {
      const b = resolveBrand(ws(plan, { brandName: "Mine" }), agency);
      expect(b).toMatchObject({ name: "Ostel", whiteLabel: false });
      expect(senderFor(b, "x@y.z", "Ostel <hello@ostel.thalorlabs.app>")).toBe("Ostel <hello@ostel.thalorlabs.app>");
    }
    expect(widgetBranding({ botName: "Ostel", showBadge: false }, resolveBrand(ws("FREE")), true)).toEqual({ botName: "Ostel", showBadge: true });
  });
  it("on for Agency: own brand first, then the agency's, never Ostel", () => {
    expect(resolveBrand(ws("AGENCY", { brandName: "Acme", brandColor: "#abcdef" }), agency)).toMatchObject({ name: "Acme", color: "#abcdef", logoUrl: agency.brandLogoUrl, whiteLabel: true });
    expect(resolveBrand(ws("AGENCY"), agency).name).toBe("Pixel");
    expect(resolveBrand(ws("AGENCY"), { ...agency, brandName: null }).name).toBe("Pixel Agency");
    expect(resolveBrand(ws("AGENCY")).name).toBe("Acme Dental");
  });
  it("Agency widgets hide the badge and replace the default bot name", () => {
    const b = resolveBrand(ws("AGENCY"), agency);
    expect(widgetBranding({ botName: "Ostel", showBadge: true }, b, true)).toEqual({ botName: "Pixel", showBadge: false });
    expect(widgetBranding({ botName: "Molly", showBadge: true }, b, false)).toEqual({ botName: "Molly", showBadge: false });
  });
  it("emails go out under the brand's display name, safely quoted", () => {
    const b = resolveBrand(ws("AGENCY", { brandName: 'Evil" <x@evil.test>' }), agency);
    expect(senderFor(b, "notify@acme.test", "Ostel <hello@b.app>")).toBe('"Evil x@evil.test" <notify@acme.test>');
    expect(bareAddress("Ostel <hello@b.app>")).toBe("hello@b.app");
  });
});

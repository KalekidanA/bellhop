import { describe, expect, it } from "vitest";
import { appManifest } from "./manifest";

describe("PWA manifest", () => {
  it("is installable as the Ostel inbox on our own host", () => {
    const m = appManifest(null);
    expect(m).toMatchObject({ name: "Ostel inbox", start_url: "/inbox", display: "standalone" });
    expect(m.icons.some((i) => i.purpose === "maskable" && i.sizes === "512x512")).toBe(true);
  });
  it("never says Ostel on a white-label custom domain", () => {
    const m = appManifest({ name: "Acme Help", logoUrl: "https://acme.example/logo.png", color: "#123456", whiteLabel: true });
    expect(JSON.stringify(m)).not.toMatch(/ostel/i);
    expect(m.icons[0]!.src).toBe("https://acme.example/logo.png");
  });
});

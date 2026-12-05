import { describe, expect, it } from "vitest";
import { hostServesWorkspace, normalizeHostname, ownsHostname } from "./hostnames";

const APP = "bellhop.thalorlabs.app";

describe("normalizeHostname", () => {
  it("accepts and normalises real hostnames", () => {
    expect(normalizeHostname("Support.Pixel-Agency.com", APP)).toBe("support.pixel-agency.com");
    expect(normalizeHostname("https://chat.pixel.io/login?x=1", APP)).toBe("chat.pixel.io");
    expect(normalizeHostname("help.pixel.co.uk.", APP)).toBe("help.pixel.co.uk");
  });
  it("rejects our own domain, IPs, single labels and junk", () => {
    for (const bad of [APP, "evil.thalorlabs.app", "thalorlabs.app", "127.0.0.1", "localhost", "intranet", "a..b.com", "-x.com", "x_y.com", "foo.local", ""]) {
      expect(normalizeHostname(bad, APP)).toBeNull();
    }
  });
});

describe("custom hostname ownership", () => {
  const row = { agencyId: "ag_1", status: "active" };
  it("only the owning agency manages a hostname", () => {
    expect(ownsHostname(row, "ag_1")).toBe(true);
    expect(ownsHostname(row, "ag_2")).toBe(false);
    expect(ownsHostname(null, "ag_1")).toBe(false);
  });
  it("serves the agency and its own clients only, once verified", () => {
    expect(hostServesWorkspace(row, { id: "ag_1", agencyId: null })).toBe(true);
    expect(hostServesWorkspace(row, { id: "cl_1", agencyId: "ag_1" })).toBe(true);
    expect(hostServesWorkspace(row, { id: "cl_9", agencyId: "ag_2" })).toBe(false);
    expect(hostServesWorkspace(row, { id: "ws_x", agencyId: null })).toBe(false);
    expect(hostServesWorkspace({ ...row, status: "pending" }, { id: "ag_1", agencyId: null })).toBe(false);
  });
});

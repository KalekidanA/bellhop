import { describe, expect, it } from "vitest";
import { availabilityCache, clearWidgetAvailability, CONFIG_TTL_MS, getCachedConfig, purgeWidgetConfig, setCachedConfig } from "./widget-config-cache";
const OWNER = { workspaceId: "ws_1", whiteLabel: false };
import type { PublicWidgetConfig } from "./widget-config";

const config = { botName: "Ostel" } as PublicWidgetConfig;

describe("widget config cache", () => {
  it("serves for 60s, per host", () => {
    setCachedConfig("pk_a", "Example.com", OWNER, [], config, 1000);
    expect(getCachedConfig("pk_a", "example.com", 1000 + CONFIG_TTL_MS)?.config).toBe(config);
    expect(getCachedConfig("pk_a", "other.host", 1000)).toBeNull();
    expect(getCachedConfig("pk_a", "example.com", 1001 + CONFIG_TTL_MS)).toBeNull();
  });

  it("is purged on save (one widget on every host, or everything)", () => {
    const now = Date.now();
    setCachedConfig("pk_b", "a.com", OWNER, [], config, now);
    setCachedConfig("pk_b", "b.com", OWNER, [], config, now);
    setCachedConfig("pk_c", "a.com", OWNER, [], config, now);
    purgeWidgetConfig("pk_b");
    expect(getCachedConfig("pk_b", "a.com", now)).toBeNull();
    expect(getCachedConfig("pk_b", "b.com", now)).toBeNull();
    expect(getCachedConfig("pk_c", "a.com", now)).not.toBeNull();
    purgeWidgetConfig();
    expect(getCachedConfig("pk_c", "a.com", now)).toBeNull();
  });
});

describe("availability cache", () => {
  it("clearWidgetAvailability drops only that workspace", () => {
    const v = { teamOnline: true, aiAvailable: true };
    availabilityCache.set("ws_a|false", { at: 1, v });
    availabilityCache.set("ws_a|true", { at: 1, v });
    availabilityCache.set("ws_b|false", { at: 1, v });
    clearWidgetAvailability("ws_a");
    expect([...availabilityCache.keys()]).toEqual(["ws_b|false"]);
    availabilityCache.clear();
  });
});

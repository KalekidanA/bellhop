import { describe, expect, it } from "vitest";
import { CONFIG_TTL_MS, getCachedConfig, purgeWidgetConfig, setCachedConfig } from "./widget-config-cache";
import type { PublicWidgetConfig } from "./widget-config";

const config = { botName: "Ostel" } as PublicWidgetConfig;

describe("widget config cache", () => {
  it("serves for 60s, per host", () => {
    setCachedConfig("pk_a", "Example.com", [], config, 1000);
    expect(getCachedConfig("pk_a", "example.com", 1000 + CONFIG_TTL_MS)?.config).toBe(config);
    expect(getCachedConfig("pk_a", "other.host", 1000)).toBeNull();
    expect(getCachedConfig("pk_a", "example.com", 1001 + CONFIG_TTL_MS)).toBeNull();
  });

  it("is purged on save (one widget on every host, or everything)", () => {
    const now = Date.now();
    setCachedConfig("pk_b", "a.com", [], config, now);
    setCachedConfig("pk_b", "b.com", [], config, now);
    setCachedConfig("pk_c", "a.com", [], config, now);
    purgeWidgetConfig("pk_b");
    expect(getCachedConfig("pk_b", "a.com", now)).toBeNull();
    expect(getCachedConfig("pk_b", "b.com", now)).toBeNull();
    expect(getCachedConfig("pk_c", "a.com", now)).not.toBeNull();
    purgeWidgetConfig();
    expect(getCachedConfig("pk_c", "a.com", now)).toBeNull();
  });
});

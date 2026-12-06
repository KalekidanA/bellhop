import type { PublicWidgetConfig } from "@/lib/widget-config";

// Per-process cache of the public widget config (the hottest public endpoint: one call per page
// view on every customer site). Entries live 60s and are purged on save in this process; other
// processes catch up within the TTL.
export const CONFIG_TTL_MS = 60_000;
const MAX_ENTRIES = 20_000;

type Entry = { at: number; publicKey: string; workspaceId: string; whiteLabel: boolean; allowedOrigins: string[]; config: PublicWidgetConfig };
const store = ((globalThis as unknown as { ostelConfigCache?: Map<string, Entry> }).ostelConfigCache ??= new Map());

const keyOf = (publicKey: string, host: string | null) => `${publicKey}|${(host ?? "").toLowerCase()}`;

export function getCachedConfig(publicKey: string, host: string | null, now = Date.now()) {
  const e = store.get(keyOf(publicKey, host));
  if (!e) return null;
  if (now - e.at > CONFIG_TTL_MS) {
    store.delete(keyOf(publicKey, host));
    return null;
  }
  return e;
}

export function setCachedConfig(publicKey: string, host: string | null, owner: { workspaceId: string; whiteLabel: boolean }, allowedOrigins: string[], config: PublicWidgetConfig, now = Date.now()) {
  if (store.size >= MAX_ENTRIES) store.delete(store.keys().next().value!);
  store.set(keyOf(publicKey, host), { at: now, publicKey, ...owner, allowedOrigins, config });
}

/** Drops cached configs: one widget's (every host), or everything (e.g. brand or plan changes). */
export function purgeWidgetConfig(publicKey?: string) {
  if (!publicKey) return store.clear();
  for (const [k, e] of store) if (e.publicKey === publicKey) store.delete(k);
}

/** Team-online + AI-available flags per workspace, kept ≤5s (never part of the 60s appearance cache). */
export type Availability = Pick<PublicWidgetConfig, "teamOnline" | "aiAvailable">;
export const AVAILABILITY_TTL_MS = 5_000;
export const availabilityCache = ((globalThis as unknown as { ostelAvailability?: Map<string, { at: number; v: Availability }> }).ostelAvailability ??= new Map());

/** Forget a workspace's cached availability (an AI key was saved, removed or started failing). */
export function clearWidgetAvailability(workspaceId: string) {
  for (const k of availabilityCache.keys()) if (k.startsWith(`${workspaceId}|`)) availabilityCache.delete(k);
}

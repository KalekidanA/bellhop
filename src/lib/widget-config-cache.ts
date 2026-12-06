import type { PublicWidgetConfig } from "@/lib/widget-config";

// Per-process cache of the public widget config (the hottest public endpoint: one call per page
// view on every customer site). Entries live 60s and are purged on save in this process; other
// processes catch up within the TTL.
export const CONFIG_TTL_MS = 60_000;
const MAX_ENTRIES = 20_000;

type Entry = { at: number; publicKey: string; allowedOrigins: string[]; config: PublicWidgetConfig };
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

export function setCachedConfig(publicKey: string, host: string | null, allowedOrigins: string[], config: PublicWidgetConfig, now = Date.now()) {
  if (store.size >= MAX_ENTRIES) store.delete(store.keys().next().value!);
  store.set(keyOf(publicKey, host), { at: now, publicKey, allowedOrigins, config });
}

/** Drops cached configs: one widget's (every host), or everything (e.g. brand or plan changes). */
export function purgeWidgetConfig(publicKey?: string) {
  if (!publicKey) return store.clear();
  for (const [k, e] of store) if (e.publicKey === publicKey) store.delete(k);
}

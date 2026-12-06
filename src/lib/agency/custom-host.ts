import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { resolveBrand, type Brand } from "./brand";

type HostInfo = { agencyId: string; status: string; brand: Brand } | null;
const cache = new Map<string, { at: number; info: HostInfo }>();
const TTL = 60_000;

const appHost = () => new URL(appUrl()).host.toLowerCase();

/** The verified custom hostname a request arrived on (null on our own host). Cached for a minute. */
export async function customHostFor(hostHeader: string | null | undefined): Promise<HostInfo> {
  const host = (hostHeader ?? "").toLowerCase().replace(/:\d+$/, "");
  if (!host || host === appHost().replace(/:\d+$/, "") || host === "localhost" || host === "127.0.0.1") return null;
  const hit = cache.get(host);
  if (hit && Date.now() - hit.at < TTL) return hit.info;
  const row = await db.customHostname.findUnique({
    where: { hostname: host },
    select: { agencyId: true, status: true, agency: { select: { plan: true, name: true, brandName: true, brandLogoUrl: true, brandColor: true } } },
  });
  const info = row && row.status === "active" && (row.agency.plan === "AGENCY" || row.agency.plan === "BUSINESS") ? { agencyId: row.agencyId, status: row.status, brand: resolveBrand(row.agency) } : null;
  cache.set(host, { at: Date.now(), info });
  return info;
}

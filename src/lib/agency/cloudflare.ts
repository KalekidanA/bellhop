import { env } from "@/lib/env";

/** Cloudflare for SaaS custom hostnames. Dev/test: BELLHOP_FAKE_CLOUDFLARE_URL points it at a fake server. */
const base = () =>
  (process.env.NODE_ENV !== "production" && process.env.BELLHOP_FAKE_CLOUDFLARE_URL?.replace(/\/$/, "")) || "https://api.cloudflare.com/client/v4";

export const cloudflareConfigured = () => !!(env().CLOUDFLARE_API_TOKEN && env().CLOUDFLARE_ZONE_ID);
export class CloudflareError extends Error {}

export type CfHostname = {
  id: string;
  hostname: string;
  status: string;
  ssl?: { status?: string; validation_records?: { txt_name?: string; txt_value?: string }[] };
  ownership_verification?: { type?: string; name?: string; value?: string };
  verification_errors?: string[];
};

async function call<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ZONE_ID: zone } = env();
  if (!token || !zone) throw new CloudflareError("Custom domains aren't set up on this server yet.");
  const res = await fetch(`${base()}/zones/${encodeURIComponent(zone)}/custom_hostnames${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as { success?: boolean; result?: T; errors?: { message?: string }[] };
  if (!res.ok || json.success === false) throw new CloudflareError(json.errors?.[0]?.message ?? `Cloudflare returned ${res.status}.`);
  return json.result as T;
}

export const createHostname = (hostname: string) => call<CfHostname>("POST", "", { hostname, ssl: { method: "txt", type: "dv" } });
export const getHostname = (id: string) => call<CfHostname>("GET", `/${encodeURIComponent(id)}`);
export const deleteHostname = (id: string) => call<unknown>("DELETE", `/${encodeURIComponent(id)}`);

/** Columns we store from a Cloudflare hostname object. */
export function hostnameFields(h: CfHostname) {
  const v = h.ssl?.validation_records?.[0];
  return {
    cloudflareId: h.id,
    status: h.status,
    sslStatus: h.ssl?.status ?? null,
    ownershipName: h.ownership_verification?.name ?? null,
    ownershipValue: h.ownership_verification?.value ?? null,
    sslTxtName: v?.txt_name ?? null,
    sslTxtValue: v?.txt_value ?? null,
    lastError: h.verification_errors?.[0] ?? null,
    ...(h.status === "active" && h.ssl?.status === "active" ? { verifiedAt: new Date() } : {}),
  };
}

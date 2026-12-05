import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { bareAddress, resolveBrand, senderFor, type Brand } from "./brand";

const fields = { plan: true, name: true, brandName: true, brandLogoUrl: true, brandColor: true } as const;

export async function loadBrand(workspaceId: string): Promise<Brand> {
  const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { ...fields, agency: { select: fields } } });
  if (!ws) return resolveBrand({ plan: "FREE", name: "", brandName: null, brandLogoUrl: null, brandColor: null });
  return resolveBrand(ws, ws.agency);
}

/** Sender for mail about a workspace: the client's verified domain if any, branded display name when white-label. */
export async function mailIdentity(workspaceId: string) {
  const [brand, domain] = await Promise.all([
    loadBrand(workspaceId),
    db.sendingDomain.findUnique({ where: { workspaceId }, select: { domain: true, status: true } }),
  ]);
  const bellhopFrom = env().EMAIL_FROM;
  const address = brand.whiteLabel && domain?.status === "verified" ? `notifications@${domain.domain}` : bareAddress(bellhopFrom);
  return { brand, from: senderFor(brand, address, bellhopFrom), emailBrand: brand.whiteLabel ? { name: brand.name, color: brand.color } : null };
}

export const inboundAddress = (token: string | null) => {
  const domain = env().INBOUND_EMAIL_DOMAIN;
  return token && domain ? `${token}@${domain}` : null;
};

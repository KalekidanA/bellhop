import { getPlanLimits } from "@/lib/plan";
import type { Plan } from "@/generated/prisma/enums";

export const BELLHOP_BRAND = { name: "Bellhop", logoUrl: null, color: "#D9572B", whiteLabel: false } as const;
export type Brand = { name: string; logoUrl: string | null; color: string; whiteLabel: boolean };
type BrandFields = { plan: Plan; name: string; brandName: string | null; brandLogoUrl: string | null; brandColor: string | null };

/**
 * What visitors and clients see. Agency workspaces are white-label: their own brand, else their
 * agency's, else the workspace name — never "Bellhop".
 */
export function resolveBrand(ws: BrandFields, agency?: Omit<BrandFields, "plan"> | null): Brand {
  if (!getPlanLimits(ws).whiteLabel) return { ...BELLHOP_BRAND };
  return {
    name: ws.brandName?.trim() || agency?.brandName?.trim() || (agency ? agency.name : ws.name),
    logoUrl: ws.brandLogoUrl || agency?.brandLogoUrl || null,
    color: ws.brandColor || agency?.brandColor || BELLHOP_BRAND.color,
    whiteLabel: true,
  };
}

/** Display name for outgoing mail: the brand when white-label, else ours. `address` is the bare sender address. */
export function senderFor(brand: Brand, address: string, bellhopFrom: string) {
  if (!brand.whiteLabel) return bellhopFrom;
  const name = brand.name.replace(/["<>\r\n\\]/g, "").slice(0, 60) || "Support";
  return `"${name}" <${address}>`;
}

/** Bare address from `Name <addr>` or `addr`. */
export const bareAddress = (from: string) => from.match(/<([^>]+)>/)?.[1] ?? from.trim();

/** A white-label widget never shows our badge or our default bot name. */
export function widgetBranding(widget: { botName: string; showBadge: boolean }, brand: Brand, badgeForced: boolean) {
  if (brand.whiteLabel) return { botName: widget.botName === BELLHOP_BRAND.name ? brand.name : widget.botName, showBadge: false };
  return { botName: widget.botName, showBadge: widget.showBadge || badgeForced };
}

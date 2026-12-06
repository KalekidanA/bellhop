import { db } from "@/lib/db";
import { teamOnline } from "@/lib/inbox";
import { getPlanLimits } from "@/lib/plan";
import type { Widget, Workspace } from "@/generated/prisma/client";
import { widgetBranding } from "@/lib/agency/brand";
import { loadBrand } from "@/lib/agency/branding";
import { AVAILABILITY_TTL_MS, availabilityCache, type Availability } from "@/lib/widget-config-cache";

export const BADGE_URL = "https://ostel.thalorlabs.app/";

/** What the embed script needs. Shape shared with widget/widget.ts (WidgetConfig). */
export type PublicWidgetConfig = {
  botName: string;
  botAvatarUrl: string | null;
  primaryColor: string;
  greeting: string;
  showBadge: boolean;
  badgeUrl: string;
  offlineEmailCapture: boolean;
  teamOnline: boolean;
  aiAvailable: boolean;
  /** Tap-to-ask buttons shown under the greeting until the visitor's first message. */
  quickQuestions: string[];
};

/** Free workspaces always show the badge, whatever the stored flag says; white-label (Agency) never does. */
export const badgeShown = (widget: Pick<Widget, "showBadge">, workspace: Pick<Workspace, "plan">) =>
  !getPlanLimits(workspace).whiteLabel && (widget.showBadge || !getPlanLimits(workspace).removeBadge);

export const badgeUrl = (referralCode: string) => `${BADGE_URL}?ref=${encodeURIComponent(referralCode)}`;

/** Live (≤5s old) team presence + AI availability; never part of the 60s appearance cache. */
export async function widgetAvailability(workspaceId: string, whiteLabel: boolean, now = Date.now()): Promise<Availability> {
  const key = `${workspaceId}|${whiteLabel}`;
  const hit = availabilityCache.get(key);
  if (hit && now - hit.at < AVAILABILITY_TTL_MS) return hit.v;
  const [online, cred] = await Promise.all([
    teamOnline(workspaceId),
    db.aiCredential.findUnique({ where: { workspaceId }, select: { lastError: true } }),
  ]);
  const v = { teamOnline: online, aiAvailable: (!!cred && !cred.lastError) || (whiteLabel && !!process.env.PLATFORM_OPENROUTER_KEY) };
  if (availabilityCache.size > 20_000) availabilityCache.clear();
  availabilityCache.set(key, { at: now, v });
  return v;
}

export async function widgetConfig(widget: Widget & { workspace: Workspace }): Promise<PublicWidgetConfig> {
  const brand = await loadBrand(widget.workspaceId);
  const { teamOnline: online, aiAvailable } = await widgetAvailability(widget.workspaceId, brand.whiteLabel);
  const branded = widgetBranding(widget, brand, badgeShown(widget, widget.workspace));
  return {
    botName: branded.botName,
    botAvatarUrl: widget.botAvatarUrl ?? (brand.whiteLabel ? brand.logoUrl : null),
    primaryColor: widget.primaryColor,
    greeting: widget.greeting,
    showBadge: branded.showBadge,
    badgeUrl: badgeUrl(widget.workspace.referralCode),
    offlineEmailCapture: widget.offlineEmailCapture,
    teamOnline: online,
    quickQuestions: widget.quickQuestions.slice(0, 4),
    aiAvailable,
  };
}

import { db } from "@/lib/db";
import { teamOnline } from "@/lib/inbox";
import { getPlanLimits } from "@/lib/plan";
import type { Widget, Workspace } from "@/generated/prisma/client";
import { widgetBranding } from "@/lib/agency/brand";
import { loadBrand } from "@/lib/agency/branding";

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

export async function widgetConfig(widget: Widget & { workspace: Workspace }): Promise<PublicWidgetConfig> {
  const [online, cred, brand] = await Promise.all([
    teamOnline(widget.workspaceId),
    db.aiCredential.findUnique({ where: { workspaceId: widget.workspaceId }, select: { lastError: true } }),
    loadBrand(widget.workspaceId),
  ]);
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
    aiAvailable: (!!cred && !cred.lastError) || (brand.whiteLabel && !!process.env.PLATFORM_OPENROUTER_KEY),
  };
}

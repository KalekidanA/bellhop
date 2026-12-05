import { db } from "@/lib/db";
import { teamOnline } from "@/lib/inbox";
import { getPlanLimits } from "@/lib/plan";
import type { Widget, Workspace } from "@/generated/prisma/client";

export const BADGE_URL = "https://bellhop.thalorlabs.app/";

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
};

/** Free workspaces always show the badge, whatever the stored flag says. */
export const badgeShown = (widget: Pick<Widget, "showBadge">, workspace: Pick<Workspace, "plan">) =>
  widget.showBadge || !getPlanLimits(workspace).removeBadge;

export const badgeUrl = (referralCode: string) => `${BADGE_URL}?ref=${encodeURIComponent(referralCode)}`;

export async function widgetConfig(widget: Widget & { workspace: Workspace }): Promise<PublicWidgetConfig> {
  const [online, cred] = await Promise.all([
    teamOnline(widget.workspaceId),
    db.aiCredential.findUnique({ where: { workspaceId: widget.workspaceId }, select: { lastError: true } }),
  ]);
  return {
    botName: widget.botName,
    botAvatarUrl: widget.botAvatarUrl,
    primaryColor: widget.primaryColor,
    greeting: widget.greeting,
    showBadge: badgeShown(widget, widget.workspace),
    badgeUrl: badgeUrl(widget.workspace.referralCode),
    offlineEmailCapture: widget.offlineEmailCapture,
    teamOnline: online,
    aiAvailable: !!cred && !cred.lastError,
  };
}

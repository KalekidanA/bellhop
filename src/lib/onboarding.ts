import "server-only";
import { db } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { checklistSteps, type ChecklistStep } from "@/lib/checklist";
import type { Plan } from "@/generated/prisma/enums";

export type { ChecklistStep };

/** Setup progress for the workspace's plan, derived from real data (nothing stored). */
export async function getChecklist(workspace: { id: string; plan: Plan; agencyId: string | null; inboundToken: string | null; brandName: string | null; brandLogoUrl: string | null }) {
  const workspaceId = workspace.id;
  const [credential, sources, widgets, installed, members, invites, sendingDomain, clients] = await Promise.all([
    db.aiCredential.count({ where: { workspaceId } }),
    db.knowledgeSource.count({ where: { workspaceId } }),
    db.widget.findMany({ where: { workspaceId }, select: { createdAt: true, updatedAt: true } }),
    // Preview chats come from the dashboard itself, so they don't count as an install.
    db.conversation.count({
      where: { workspaceId, widgetId: { not: null }, NOT: { pageUrl: { startsWith: appUrl() } } },
    }),
    db.membership.count({ where: { workspaceId } }),
    db.invite.count({ where: { workspaceId } }),
    db.sendingDomain.count({ where: { workspaceId, verifiedAt: { not: null } } }),
    db.workspace.count({ where: { agencyId: workspaceId } }),
  ]);
  const customized = widgets.some((w) => w.updatedAt.getTime() - w.createdAt.getTime() > 1000);
  return checklistSteps(
    workspace.plan,
    {
      aiConnected: credential > 0,
      knowledge: sources > 0,
      customized,
      installed: installed > 0,
      team: members > 1 || invites > 0,
      supportEmail: !!workspace.inboundToken,
      sendingDomain: sendingDomain > 0,
      clients: clients > 0,
      clientBrand: !!(workspace.brandName || workspace.brandLogoUrl),
    },
    { isClient: !!workspace.agencyId },
  );
}

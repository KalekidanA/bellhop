import { db } from "@/lib/db";
import { createWorkspace } from "@/lib/workspace";
import { canAddClient, getPlanLimits } from "@/lib/plan";
import { randomToken } from "@/lib/tokens";
import { sealString } from "@/lib/crypto";
import { newWebhookSecret } from "@/lib/webhook-signing";
import { webhookSecretAad } from "@/lib/alerts";
import type { Role } from "@/generated/prisma/enums";

/** Role an agency member gets inside a client: owners/admins administer, agents stay agents. */
const clientRole = (agencyRole: Role): Role => (agencyRole === "AGENT" ? "AGENT" : "ADMIN");

export const newInboundToken = () => randomToken(12).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 16).padEnd(16, "0");

export async function clientCount(agencyId: string) {
  return db.workspace.count({ where: { agencyId } });
}

/**
 * Creates a client workspace billed to the agency. The creating owner is OWNER; agency members
 * with "all clients" access join automatically. Optionally clones another client's setup.
 */
export async function createClient(o: { agencyId: string; ownerId: string; name: string; cloneFromId?: string | null }) {
  const agency = await db.workspace.findUniqueOrThrow({ where: { id: o.agencyId }, select: { plan: true, agencyExtraClients: true } });
  const limits = getPlanLimits(agency);
  if (!canAddClient(limits, agency.agencyExtraClients, await clientCount(o.agencyId))) return { error: "limit" as const };
  const source = o.cloneFromId
    ? await db.workspace.findFirst({
        where: { id: o.cloneFromId, OR: [{ agencyId: o.agencyId }, { id: o.agencyId }] },
        select: { brandName: true, brandLogoUrl: true, brandColor: true, widgets: { orderBy: { createdAt: "asc" }, take: 1 }, alertChannels: true },
      })
    : null;

  const ws = await db.$transaction(async (tx) => {
    const ws = await createWorkspace(tx, { ownerId: o.ownerId, name: o.name });
    await tx.workspace.update({ where: { id: ws.id }, data: { agencyId: o.agencyId, plan: agency.plan, inboundToken: newInboundToken() } });
    const team = await tx.membership.findMany({ where: { workspaceId: o.agencyId, allClients: true, userId: { not: o.ownerId } } });
    for (const m of team) await tx.membership.create({ data: { userId: m.userId, workspaceId: ws.id, role: clientRole(m.role) } });

    if (source) {
      const w = source.widgets[0];
      if (w) {
        await tx.widget.updateMany({
          where: { workspaceId: ws.id },
          data: {
            primaryColor: w.primaryColor,
            botName: w.botName,
            botAvatarUrl: w.botAvatarUrl,
            greeting: w.greeting,
            offlineEmailCapture: w.offlineEmailCapture,
            showBadge: w.showBadge,
            systemPrompt: w.systemPrompt,
          },
        });
      }
      await tx.workspace.update({ where: { id: ws.id }, data: { brandName: source.brandName, brandLogoUrl: source.brandLogoUrl, brandColor: source.brandColor } });
      for (const c of source.alertChannels) {
        const created = await tx.alertChannel.create({
          data: { workspaceId: ws.id, kind: c.kind, target: c.target, onEscalation: c.onEscalation, onLowConfidence: c.onLowConfidence, onOfflineMessage: c.onOfflineMessage },
        });
        // Webhooks get a fresh signing secret (secrets are bound to their channel and never copied).
        if (c.kind === "WEBHOOK") await tx.alertChannel.update({ where: { id: created.id }, data: { secret: sealString(newWebhookSecret(), webhookSecretAad(created.id)) } });
      }
    }
    return ws;
  });
  return { workspace: ws };
}

/** Gives an agency member access to all clients, chosen ones, or none (owner keeps every client). */
export async function setClientAccess(o: { agencyId: string; membershipId: string; mode: "all" | "some" | "none"; clientIds: string[] }) {
  const member = await db.membership.findFirst({ where: { id: o.membershipId, workspaceId: o.agencyId } });
  if (!member || member.role === "OWNER") return false;
  const clients = await db.workspace.findMany({ where: { agencyId: o.agencyId }, select: { id: true } });
  const wanted = new Set(o.mode === "all" ? clients.map((c) => c.id) : o.mode === "some" ? o.clientIds.filter((id) => clients.some((c) => c.id === id)) : []);
  await db.$transaction(async (tx) => {
    await tx.membership.update({ where: { id: member.id }, data: { allClients: o.mode === "all" } });
    for (const c of clients) {
      const existing = await tx.membership.findUnique({ where: { userId_workspaceId: { userId: member.userId, workspaceId: c.id } } });
      if (wanted.has(c.id) && !existing) await tx.membership.create({ data: { userId: member.userId, workspaceId: c.id, role: clientRole(member.role) } });
      // Never remove a client-side owner.
      if (!wanted.has(c.id) && existing && existing.role !== "OWNER") await tx.membership.delete({ where: { id: existing.id } });
    }
  });
  return true;
}


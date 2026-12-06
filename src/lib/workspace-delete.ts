import "server-only";
import { db } from "@/lib/db";
import { deleteHostname } from "@/lib/agency/cloudflare";
import { deleteDomain } from "@/lib/agency/resend";
import { redactError } from "@/lib/ai/keys";
import { purgeWidgetConfig } from "@/lib/widget-config-cache";
import { deleteBlocker } from "@/lib/workspace-delete-rules";

/**
 * Deletes a workspace and everything in it (every workspace table cascades). Custom hostnames and the
 * sending domain are removed from Cloudflare/Resend first, best effort. Billing records (UsageLedger,
 * FoundingSlot, StripeEvent) have no foreign key and are kept, as the privacy policy says.
 */
export async function deleteWorkspace(workspaceId: string): Promise<{ error: string } | { ok: true }> {
  const ws = await db.workspace.findUnique({
    where: { id: workspaceId },
    select: { stripeSubscriptionId: true, subscriptionStatus: true, _count: { select: { clients: true } } },
  });
  if (!ws) return { ok: true };
  const blocker = deleteBlocker({ ...ws, clientCount: ws._count.clients });
  if (blocker) return { error: blocker };

  const [hosts, sending] = await Promise.all([
    db.customHostname.findMany({ where: { agencyId: workspaceId }, select: { cloudflareId: true } }),
    db.sendingDomain.findUnique({ where: { workspaceId }, select: { resendId: true } }),
  ]);
  for (const h of hosts) if (h.cloudflareId) await deleteHostname(h.cloudflareId).catch((e) => console.error("[cf]", redactError(e)));
  if (sending?.resendId) await deleteDomain(sending.resendId).catch((e) => console.error("[resend]", redactError(e)));

  await db.workspace.delete({ where: { id: workspaceId } });
  purgeWidgetConfig();
  return { ok: true };
}

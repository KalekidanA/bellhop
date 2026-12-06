/** Stripe statuses that still bill (or may still bill) the customer. */
const LIVE = new Set(["active", "trialing", "past_due", "unpaid", "incomplete"]);

/** Why a workspace can't be deleted yet, in plain words; null when it can. */
export function deleteBlocker(ws: { stripeSubscriptionId: string | null; subscriptionStatus: string | null; clientCount: number }) {
  if (ws.stripeSubscriptionId && LIVE.has(ws.subscriptionStatus ?? "active"))
    return "Cancel your plan in Billing first. You can delete the workspace once the plan has ended.";
  if (ws.clientCount > 0)
    return `This agency still has ${ws.clientCount} client workspace${ws.clientCount === 1 ? "" : "s"}. Delete those first: switch to each one, then Settings → Delete workspace.`;
  return null;
}

/** The owner types the workspace name to confirm (trimmed, case-insensitive). */
export const confirmsName = (typed: unknown, name: string) => String(typed ?? "").trim().toLowerCase() === name.trim().toLowerCase();

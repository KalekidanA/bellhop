import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { checkoutLink, subscriptionState, type StripeEvent } from "./stripe-events";

type Tx = Prisma.TransactionClient;
export type WebhookResult = "processed" | "duplicate" | "ignored";

const isNewer = (eventAt: Date, last: Date | null) => !last || eventAt >= last;

async function onCheckoutCompleted(tx: Tx, event: StripeEvent, eventAt: Date) {
  const link = checkoutLink(event.data.object);
  if (!link) return null;
  const ws = await tx.workspace.findUnique({ where: { id: link.workspaceId }, select: { id: true, stripeEventAt: true } });
  if (!ws) return null;
  const activate = link.paid && isNewer(eventAt, ws.stripeEventAt);
  await tx.workspace.update({
    where: { id: ws.id },
    data: {
      stripeCustomerId: link.customerId,
      stripeSubscriptionId: link.subscriptionId,
      ...(activate ? { plan: "PRO", subscriptionStatus: "active", cancelAtPeriodEnd: false, stripeEventAt: eventAt } : {}),
    },
  });
  return ws.id;
}

async function onSubscription(tx: Tx, event: StripeEvent, eventAt: Date) {
  const s = subscriptionState(event.data.object);
  if (!s) return null;
  const select = { id: true, stripeSubscriptionId: true, stripeCustomerId: true, stripeEventAt: true } as const;
  const ws =
    (await tx.workspace.findUnique({ where: { stripeSubscriptionId: s.subscriptionId }, select })) ??
    (s.workspaceId ? await tx.workspace.findUnique({ where: { id: s.workspaceId }, select }) : null) ??
    (s.customerId ? await tx.workspace.findUnique({ where: { stripeCustomerId: s.customerId }, select }) : null);
  if (!ws) return null;
  // An old subscription ending must not downgrade a workspace that has since subscribed again.
  if (ws.stripeSubscriptionId && ws.stripeSubscriptionId !== s.subscriptionId && s.plan !== "PRO") return null;
  if (!isNewer(eventAt, ws.stripeEventAt)) return null;
  await tx.workspace.update({
    where: { id: ws.id },
    data: {
      plan: s.plan,
      subscriptionStatus: s.status,
      planRenewsAt: s.renewsAt,
      cancelAtPeriodEnd: s.cancelAtPeriodEnd,
      stripeSubscriptionId: s.subscriptionId,
      ...(s.customerId && !ws.stripeCustomerId ? { stripeCustomerId: s.customerId } : {}),
      stripeEventAt: eventAt,
    },
  });
  return ws.id;
}

/**
 * Applies a verified Stripe event once. The event id is recorded in the same transaction as its
 * effect, so a redelivery (or a concurrent duplicate) is a no-op and a failed apply is retried by Stripe.
 */
export async function handleStripeEvent(event: StripeEvent): Promise<WebhookResult> {
  const eventAt = new Date(event.created * 1000);
  try {
    return await db.$transaction(async (tx) => {
      await tx.stripeEvent.create({ data: { id: event.id, type: event.type } });
      let workspaceId: string | null = null;
      if (event.type === "checkout.session.completed") workspaceId = await onCheckoutCompleted(tx, event, eventAt);
      else if (event.type.startsWith("customer.subscription.")) workspaceId = await onSubscription(tx, event, eventAt);
      if (!workspaceId) return "ignored";
      await tx.stripeEvent.update({ where: { id: event.id }, data: { workspaceId } });
      return "processed";
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return "duplicate";
    throw e;
  }
}

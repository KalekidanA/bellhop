import { verifyWebhook } from "@/lib/webhook-signing";
import type { Plan } from "@/generated/prisma/enums";

// Stripe signs webhooks exactly like our own alerts: `Stripe-Signature: t=…,v1=<HMAC-SHA256(secret, "t.body")>`.
export const verifyStripeSignature = (secret: string, rawBody: string, header: string | null, now?: number) =>
  verifyWebhook(secret, rawBody, header, { now });

export type StripeEvent = { id: string; type: string; created: number; data: { object: Record<string, unknown> } };

/** Parses the verified body; returns null for anything that isn't shaped like a Stripe event. */
export function parseStripeEvent(rawBody: string): StripeEvent | null {
  try {
    const e = JSON.parse(rawBody) as Partial<StripeEvent>;
    if (typeof e.id !== "string" || typeof e.type !== "string" || typeof e.created !== "number") return null;
    if (!e.data || typeof e.data.object !== "object" || !e.data.object) return null;
    return e as StripeEvent;
  } catch {
    return null;
  }
}

// past_due keeps Pro while Stripe retries the card; unpaid/canceled/incomplete* fall back to Free.
const PRO_STATUSES = new Set(["active", "trialing", "past_due"]);

export type SubscriptionState = {
  subscriptionId: string;
  customerId: string | null;
  workspaceId: string | null;
  status: string;
  plan: Plan;
  renewsAt: Date | null;
  cancelAtPeriodEnd: boolean;
};

const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const idOf = (v: unknown) => str(v) ?? (v && typeof v === "object" ? str((v as { id?: unknown }).id) : null);

/** Workspace state from a Stripe Subscription object (period end lives on items since API 2025-03-31.basil). */
export function subscriptionState(sub: Record<string, unknown>): SubscriptionState | null {
  const subscriptionId = str(sub.id);
  const status = str(sub.status);
  if (!subscriptionId || !status) return null;
  const items = (sub.items as { data?: { current_period_end?: unknown }[] } | undefined)?.data ?? [];
  const ends = [sub.current_period_end, ...items.map((i) => i.current_period_end)].filter((n): n is number => typeof n === "number");
  const cancelAt = typeof sub.cancel_at === "number" ? sub.cancel_at : null;
  const end = ends.length ? Math.max(...ends) : cancelAt;
  return {
    subscriptionId,
    customerId: idOf(sub.customer),
    workspaceId: str((sub.metadata as Record<string, unknown> | undefined)?.workspaceId),
    status,
    plan: PRO_STATUSES.has(status) ? "PRO" : "FREE",
    renewsAt: end ? new Date(end * 1000) : null,
    cancelAtPeriodEnd: sub.cancel_at_period_end === true || cancelAt !== null,
  };
}

/** Linking info from a completed Checkout Session (we set client_reference_id = workspace id). */
export function checkoutLink(session: Record<string, unknown>) {
  if (session.mode !== "subscription") return null;
  const workspaceId = str(session.client_reference_id) ?? str((session.metadata as Record<string, unknown> | undefined)?.workspaceId);
  const subscriptionId = idOf(session.subscription);
  const customerId = idOf(session.customer);
  if (!workspaceId || !subscriptionId || !customerId) return null;
  return { workspaceId, subscriptionId, customerId, paid: session.status === "complete" && session.payment_status !== "unpaid" };
}

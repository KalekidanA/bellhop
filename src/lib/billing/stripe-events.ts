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

// past_due keeps the paid plan while Stripe retries the card; unpaid/canceled/incomplete* fall back to Free.
const PAID_STATUSES = new Set(["active", "trialing", "past_due"]);

/** Our Stripe price ids (from env). Unknown prices are treated as Pro (the original single plan). */
export type PriceIds = { pro?: string; agency?: string; extraClient?: string };

type Item = { id?: unknown; price?: unknown; quantity?: unknown; current_period_end?: unknown };
const priceId = (item: Item) => idOf(item.price);

/** Maps a subscription's line items to a plan: any Agency price → AGENCY, else PRO. */
export function planForItems(items: Item[], prices: PriceIds): Plan {
  if (prices.agency && items.some((i) => priceId(i) === prices.agency)) return "AGENCY";
  return "PRO";
}

/** Paid extra client seats (quantity on the add-on price) and that item's id. */
export function extraClientsFromItems(items: Item[], prices: PriceIds) {
  const item = prices.extraClient ? items.find((i) => priceId(i) === prices.extraClient) : undefined;
  const quantity = typeof item?.quantity === "number" ? item.quantity : 0;
  return { extraClients: item ? Math.max(0, quantity) : 0, itemId: item ? str(item.id) : null };
}

export type SubscriptionState = {
  subscriptionId: string;
  customerId: string | null;
  workspaceId: string | null;
  status: string;
  plan: Plan;
  renewsAt: Date | null;
  cancelAtPeriodEnd: boolean;
  extraClients: number;
  extraClientItemId: string | null;
};

const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const idOf = (v: unknown) => str(v) ?? (v && typeof v === "object" ? str((v as { id?: unknown }).id) : null);

/** Workspace state from a Stripe Subscription object (period end lives on items since API 2025-03-31.basil). */
export function subscriptionState(sub: Record<string, unknown>, prices: PriceIds = {}): SubscriptionState | null {
  const subscriptionId = str(sub.id);
  const status = str(sub.status);
  if (!subscriptionId || !status) return null;
  const items = (sub.items as { data?: Item[] } | undefined)?.data ?? [];
  const paid = PAID_STATUSES.has(status);
  const extras = extraClientsFromItems(items, prices);
  const ends = [sub.current_period_end, ...items.map((i) => i.current_period_end)].filter((n): n is number => typeof n === "number");
  const cancelAt = typeof sub.cancel_at === "number" ? sub.cancel_at : null;
  const end = ends.length ? Math.max(...ends) : cancelAt;
  return {
    subscriptionId,
    customerId: idOf(sub.customer),
    workspaceId: str((sub.metadata as Record<string, unknown> | undefined)?.workspaceId),
    status,
    plan: paid ? planForItems(items, prices) : "FREE",
    renewsAt: end ? new Date(end * 1000) : null,
    cancelAtPeriodEnd: sub.cancel_at_period_end === true || cancelAt !== null,
    extraClients: paid ? extras.extraClients : 0,
    extraClientItemId: extras.itemId,
  };
}

/** Linking info from a completed Checkout Session (we set client_reference_id = workspace id). */
export function checkoutLink(session: Record<string, unknown>) {
  if (session.mode !== "subscription") return null;
  const workspaceId = str(session.client_reference_id) ?? str((session.metadata as Record<string, unknown> | undefined)?.workspaceId);
  const subscriptionId = idOf(session.subscription);
  const customerId = idOf(session.customer);
  if (!workspaceId || !subscriptionId || !customerId) return null;
  const plan: Plan = (session.metadata as Record<string, unknown> | undefined)?.plan === "AGENCY" ? "AGENCY" : "PRO";
  return { workspaceId, subscriptionId, customerId, plan, paid: session.status === "complete" && session.payment_status !== "unpaid" };
}

export type TopupKind = "AI_TOPUP" | "SMS_TOPUP";

/** A paid one-time top-up Checkout (we set metadata.topup and metadata.workspaceId = the agency). */
export function topupFromCheckout(session: Record<string, unknown>): { agencyId: string; kind: TopupKind; sessionId: string } | null {
  if (session.mode !== "payment" || session.payment_status !== "paid") return null;
  const meta = (session.metadata as Record<string, unknown> | undefined) ?? {};
  const kind = meta.topup === "ai" ? "AI_TOPUP" : meta.topup === "sms" ? "SMS_TOPUP" : null;
  const agencyId = str(meta.workspaceId);
  const sessionId = str(session.id);
  if (!kind || !agencyId || !sessionId) return null;
  return { agencyId, kind, sessionId };
}

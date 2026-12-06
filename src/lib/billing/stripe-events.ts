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

/** Our 7 Stripe price ids (from env). Unknown prices are treated as regular Pro (the original single plan). */
export type PriceIds = {
  pro?: string;
  business?: string;
  agency?: string;
  proFounding?: string;
  businessFounding?: string;
  agencyFounding?: string;
  extraClient?: string;
};
export type PaidPlan = "PRO" | "BUSINESS" | "AGENCY";

type Item = { id?: unknown; price?: unknown; quantity?: unknown; current_period_end?: unknown };
const priceId = (item: Item) => idOf(item.price);

// Highest plan first, so a subscription that somehow carries two base prices gets the bigger plan.
const PLAN_PRICES: { plan: PaidPlan; founding: boolean; key: keyof PriceIds }[] = [
  { plan: "AGENCY", founding: true, key: "agencyFounding" },
  { plan: "AGENCY", founding: false, key: "agency" },
  { plan: "BUSINESS", founding: true, key: "businessFounding" },
  { plan: "BUSINESS", founding: false, key: "business" },
  { plan: "PRO", founding: true, key: "proFounding" },
  { plan: "PRO", founding: false, key: "pro" },
];

/** The base (plan) line item: its plan, whether it is a founding price, and its item id. */
export function basePlanItem(items: Item[], prices: PriceIds) {
  for (const p of PLAN_PRICES) {
    const id = prices[p.key];
    const item = id ? items.find((i) => priceId(i) === id) : undefined;
    if (item) return { plan: p.plan, founding: p.founding, itemId: str(item.id) };
  }
  const other = items.find((i) => !prices.extraClient || priceId(i) !== prices.extraClient);
  return { plan: "PRO" as const, founding: false, itemId: other ? str(other.id) : null };
}

/** Maps a subscription's line items to a plan (regular or founding price). */
export const planForItems = (items: Item[], prices: PriceIds): Plan => basePlanItem(items, prices).plan;

/** The price to charge for a plan; founding members get that plan's founding price (undefined if not configured). */
export function priceFor(plan: PaidPlan, founding: boolean, prices: PriceIds) {
  const p = PLAN_PRICES.find((x) => x.plan === plan && x.founding === founding)!;
  return prices[p.key];
}

/** Stripe `POST /subscriptions/{id}` params to move a subscription to another paid plan, keeping founding status. */
export function planSwitchParams(o: { baseItemId: string; extraClientItemId: string | null; target: PaidPlan; founding: boolean; prices: PriceIds }) {
  const price = priceFor(o.target, o.founding, o.prices);
  if (!price) throw new Error(`No Stripe price configured for ${o.target}${o.founding ? " (founding)" : ""}.`);
  return {
    "items[0][id]": o.baseItemId,
    "items[0][price]": price,
    ...(o.extraClientItemId && o.target !== "AGENCY" ? { "items[1][id]": o.extraClientItemId, "items[1][deleted]": "true" } : {}),
    proration_behavior: "create_prorations",
    "metadata[plan]": o.target,
  } as Record<string, string>;
}

/** Founding status after a subscription event: only while paid, on a founding price, with a confirmed place. */
export const foundingAfter = (s: Pick<SubscriptionState, "plan" | "founding">, slotConfirmed: boolean) => s.plan !== "FREE" && s.founding && slotConfirmed;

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
  /** Paid and on a founding price. */
  founding: boolean;
  baseItemId: string | null;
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
  const base = basePlanItem(items, prices);
  const ends = [sub.current_period_end, ...items.map((i) => i.current_period_end)].filter((n): n is number => typeof n === "number");
  const cancelAt = typeof sub.cancel_at === "number" ? sub.cancel_at : null;
  const end = ends.length ? Math.max(...ends) : cancelAt;
  return {
    subscriptionId,
    customerId: idOf(sub.customer),
    workspaceId: str((sub.metadata as Record<string, unknown> | undefined)?.workspaceId),
    status,
    plan: paid ? base.plan : "FREE",
    founding: paid && base.founding,
    baseItemId: base.itemId,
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
  const meta = (session.metadata as Record<string, unknown> | undefined) ?? {};
  const plan: PaidPlan = meta.plan === "AGENCY" || meta.plan === "BUSINESS" ? meta.plan : "PRO";
  return { workspaceId, subscriptionId, customerId, plan, founding: meta.founding === "1", paid: session.status === "complete" && session.payment_status !== "unpaid" };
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

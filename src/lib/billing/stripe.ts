import "server-only";
import { env } from "@/lib/env";
import { CHECKOUT_TTL_MS, foundingLimit, foundingSpotsLeft } from "./founding";
import { basePlanItem, extraClientsFromItems, planSwitchParams, priceFor, type PaidPlan } from "./stripe-events";
import { priceIds } from "./webhook";

/** Minimal Stripe REST client (form-encoded POST, no SDK). */
function apiBase() {
  const fake = process.env.BELLHOP_FAKE_STRIPE_URL;
  return fake && env().NODE_ENV !== "production" ? fake.replace(/\/$/, "") : "https://api.stripe.com/v1";
}

export const stripeConfigured = () => !!(env().STRIPE_SECRET_KEY && env().STRIPE_PRICE_PRO);

function encode(params: Record<string, string | number | undefined>) {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined) body.append(k, String(v));
  return body;
}

export class StripeError extends Error {}

async function post<T>(path: string, params: Record<string, string | number | undefined> | null, idempotencyKey?: string): Promise<T> {
  const key = env().STRIPE_SECRET_KEY;
  if (!key) throw new StripeError("Stripe isn't configured.");
  const res = await fetch(`${apiBase()}${path}`, {
    method: params ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${key}`,
      ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: params ? encode(params) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) throw new StripeError(json.error?.message ?? `Stripe returned ${res.status}.`);
  return json;
}

export const agencyConfigured = () => planConfigured("AGENCY");

/** Checkout for a plan is offered only when its regular price is configured. */
export const planConfigured = (plan: PaidPlan) => !!(env().STRIPE_SECRET_KEY && priceFor(plan, false, priceIds()));
/** Founding price configured for this plan (otherwise everyone pays the regular price). */
export const foundingConfigured = (plan: PaidPlan) => !!priceFor(plan, true, priceIds());

/** The live founding offer for pricing pages: null when sold out or no founding prices are set up. */
export async function foundingOffer() {
  if (!(["PRO", "BUSINESS", "AGENCY"] as const).some(foundingConfigured)) return null;
  const limit = foundingLimit();
  const left = await foundingSpotsLeft({ limit });
  return left > 0 ? { left, limit } : null;
}

export function createCheckoutSession(p: {
  workspaceId: string;
  customerId: string | null;
  email: string;
  successUrl: string;
  cancelUrl: string;
  plan?: PaidPlan;
  /** A founding place was reserved: charge the founding price; the session expires when the reservation would. */
  founding?: { expiresAt: Date };
}) {
  const plan = p.plan ?? "PRO";
  const price = priceFor(plan, !!p.founding, priceIds());
  if (!price) throw new StripeError("That plan isn't set up on this server yet.");
  return post<{ id: string; url: string }>("/checkout/sessions", {
    mode: "subscription",
    "line_items[0][price]": price,
    "line_items[0][quantity]": 1,
    client_reference_id: p.workspaceId,
    "metadata[workspaceId]": p.workspaceId,
    "metadata[plan]": plan,
    ...(p.founding ? { "metadata[founding]": "1", expires_at: Math.floor((Date.now() + CHECKOUT_TTL_MS) / 1000) + 30 } : {}),
    "subscription_data[metadata][workspaceId]": p.workspaceId,
    ...(p.customerId ? { customer: p.customerId } : { customer_email: p.email }),
    // Founding prices are already the discount; no stacking with promotion codes.
    ...(p.founding ? {} : { allow_promotion_codes: "true" }),
    success_url: p.successUrl,
    cancel_url: p.cancelUrl,
  });
}

type StripeSubscription = { id: string; items?: { data?: { id?: string; price?: unknown; quantity?: number }[] } };

/** Moves an active subscription to another paid plan (prorated), keeping founding status via the founding price. */
export async function switchSubscriptionPlan(p: { subscriptionId: string; target: PaidPlan; founding: boolean }) {
  const prices = priceIds();
  const sub = await post<StripeSubscription>(`/subscriptions/${encodeURIComponent(p.subscriptionId)}`, null);
  const items = sub.items?.data ?? [];
  const base = basePlanItem(items, prices);
  if (!base.itemId) throw new StripeError("This subscription has no plan item to change.");
  const extra = extraClientsFromItems(items, prices);
  const params = planSwitchParams({ baseItemId: base.itemId, extraClientItemId: extra.itemId, target: p.target, founding: p.founding, prices });
  return post(`/subscriptions/${encodeURIComponent(p.subscriptionId)}`, params);
}

export function createPortalSession(p: { customerId: string; returnUrl: string }) {
  return post<{ id: string; url: string }>("/billing_portal/sessions", { customer: p.customerId, return_url: p.returnUrl });
}

/** One-time top-up (AI or SMS) for an agency; the webhook applies it once per Checkout Session. */
export function createTopupCheckout(p: { agencyId: string; customerId: string | null; email: string; kind: "ai" | "sms"; successUrl: string; cancelUrl: string }) {
  const price = p.kind === "ai" ? env().STRIPE_PRICE_AI_TOPUP : env().STRIPE_PRICE_SMS_TOPUP;
  if (!price) throw new StripeError("Top-ups aren't set up on this server yet.");
  return post<{ id: string; url: string }>("/checkout/sessions", {
    mode: "payment",
    "line_items[0][price]": price,
    "line_items[0][quantity]": 1,
    client_reference_id: p.agencyId,
    "metadata[workspaceId]": p.agencyId,
    "metadata[topup]": p.kind,
    ...(p.customerId ? { customer: p.customerId } : { customer_email: p.email }),
    success_url: p.successUrl,
    cancel_url: p.cancelUrl,
  });
}

/** Adds one paid client seat ($9/mo) to the agency subscription, prorated. */
export function addExtraClientSeat(p: { subscriptionId: string; itemId: string | null; current: number; agencyId: string }) {
  const price = env().STRIPE_PRICE_AGENCY_EXTRA_CLIENT;
  if (!price) throw new StripeError("Extra client seats aren't set up on this server yet.");
  const key = `seat:${p.agencyId}:${p.current + 1}`;
  if (p.itemId) return post(`/subscription_items/${encodeURIComponent(p.itemId)}`, { quantity: p.current + 1, proration_behavior: "create_prorations" }, key);
  return post("/subscription_items", { subscription: p.subscriptionId, price, quantity: 1, proration_behavior: "create_prorations" }, key);
}

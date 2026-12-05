import "server-only";
import { env } from "@/lib/env";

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

async function post<T>(path: string, params: Record<string, string | number | undefined>, idempotencyKey?: string): Promise<T> {
  const key = env().STRIPE_SECRET_KEY;
  if (!key) throw new StripeError("Stripe isn't configured.");
  const res = await fetch(`${apiBase()}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: encode(params),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok) throw new StripeError(json.error?.message ?? `Stripe returned ${res.status}.`);
  return json;
}

export const agencyConfigured = () => !!(env().STRIPE_SECRET_KEY && env().STRIPE_PRICE_AGENCY);

export function createCheckoutSession(p: {
  workspaceId: string;
  customerId: string | null;
  email: string;
  successUrl: string;
  cancelUrl: string;
  plan?: "PRO" | "AGENCY";
}) {
  const plan = p.plan ?? "PRO";
  return post<{ id: string; url: string }>("/checkout/sessions", {
    mode: "subscription",
    "line_items[0][price]": plan === "AGENCY" ? env().STRIPE_PRICE_AGENCY : env().STRIPE_PRICE_PRO,
    "line_items[0][quantity]": 1,
    client_reference_id: p.workspaceId,
    "metadata[workspaceId]": p.workspaceId,
    "metadata[plan]": plan,
    "subscription_data[metadata][workspaceId]": p.workspaceId,
    ...(p.customerId ? { customer: p.customerId } : { customer_email: p.email }),
    allow_promotion_codes: "true",
    success_url: p.successUrl,
    cancel_url: p.cancelUrl,
  });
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

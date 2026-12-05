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

export function createCheckoutSession(p: { workspaceId: string; customerId: string | null; email: string; successUrl: string; cancelUrl: string }) {
  return post<{ id: string; url: string }>("/checkout/sessions", {
    mode: "subscription",
    "line_items[0][price]": env().STRIPE_PRICE_PRO,
    "line_items[0][quantity]": 1,
    client_reference_id: p.workspaceId,
    "metadata[workspaceId]": p.workspaceId,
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

"use server";

import { redactError } from "@/lib/ai/keys";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createCheckoutSession, createPortalSession, stripeConfigured, StripeError } from "@/lib/billing/stripe";
import { appUrl } from "@/lib/env";
import type { FormState } from "../../(auth)/actions";

const failure = (e: unknown): FormState => {
  if (!(e instanceof StripeError)) console.error("stripe request failed", redactError(e));
  return { error: "We couldn't reach Stripe. Please try again in a moment." };
};

export async function startCheckout(): Promise<FormState> {
  const { workspace, user } = await requireRole("OWNER");
  if (!stripeConfigured()) return { error: "Billing isn't set up on this server yet." };
  if (workspace.plan === "PRO" && workspace.stripeCustomerId) return openPortal();
  let url: string;
  try {
    ({ url } = await createCheckoutSession({
      workspaceId: workspace.id,
      customerId: workspace.stripeCustomerId,
      email: user.email,
      successUrl: `${appUrl()}/billing?checkout=success`,
      cancelUrl: `${appUrl()}/billing?checkout=cancelled`,
    }));
  } catch (e) {
    return failure(e);
  }
  redirect(url);
}

export async function openPortal(): Promise<FormState> {
  const { workspace } = await requireRole("OWNER");
  if (!workspace.stripeCustomerId) return { error: "There's no billing account yet. Upgrade first." };
  let url: string;
  try {
    ({ url } = await createPortalSession({ customerId: workspace.stripeCustomerId, returnUrl: `${appUrl()}/billing` }));
  } catch (e) {
    return failure(e);
  }
  redirect(url);
}

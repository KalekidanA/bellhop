"use server";

import { redactError } from "@/lib/ai/keys";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { agencyConfigured, createCheckoutSession, createPortalSession, createTopupCheckout, stripeConfigured, StripeError } from "@/lib/billing/stripe";
import { appUrl, env } from "@/lib/env";
import { db } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { agencyContextFor } from "@/lib/agency/context";
import { MAX_TOPUPS_PER_PERIOD } from "@/lib/agency/quota";
import { quotaRow } from "@/lib/agency/usage";
import { authRateLimited } from "@/lib/auth-limits";
import type { FormState } from "../../(auth)/actions";

const failure = (e: unknown): FormState => {
  if (!(e instanceof StripeError)) console.error("stripe request failed", redactError(e));
  return { error: "We couldn't reach Stripe. Please try again in a moment." };
};

export async function startCheckout(_?: FormState, form?: FormData): Promise<FormState> {
  const { workspace, user } = await requireRole("OWNER");
  const plan = form?.get("plan") === "AGENCY" ? "AGENCY" : "PRO";
  if (workspace.agencyId) return { error: "This client is billed through its agency." };
  if (!stripeConfigured() || (plan === "AGENCY" && !agencyConfigured())) return { error: "Billing isn't set up on this server yet." };
  // Already subscribed: plan changes (Pro ↔ Agency) happen in the Customer Portal.
  if (workspace.plan !== "FREE" && workspace.stripeCustomerId) return openPortal();
  let url: string;
  try {
    ({ url } = await createCheckoutSession({
      plan,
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

export async function buyTopup(_: FormState, form: FormData): Promise<FormState> {
  const { workspace, user } = await requireRole("OWNER");
  const kind = form.get("kind") === "sms" ? "sms" : "ai";
  const agency = await agencyContextFor(workspace.id);
  if (!agency || agency.isClient) return { error: "Top-ups are bought from the agency workspace." };
  const row = await quotaRow(agency.agencyId, agency.period);
  if ((kind === "ai" ? row.aiTopups : row.smsTopups) >= MAX_TOPUPS_PER_PERIOD) return { error: "That's the most top-ups for one period. Contact support." };
  let url: string;
  try {
    ({ url } = await createTopupCheckout({
      agencyId: workspace.id,
      customerId: workspace.stripeCustomerId,
      email: user.email,
      kind,
      successUrl: `${appUrl()}/billing?topup=success`,
      cancelUrl: `${appUrl()}/billing`,
    }));
  } catch (e) {
    return e instanceof StripeError ? { error: e.message } : failure(e);
  }
  redirect(url);
}

export async function requestSetup(_: FormState, form: FormData): Promise<FormState> {
  const { workspace, user } = await requireRole("OWNER");
  if (workspace.plan !== "AGENCY") return { error: "Done-for-you setup is part of the Agency plan." };
  const to = env().SUPPORT_EMAIL;
  if (!to) return { error: "Setup requests aren't set up on this server (SUPPORT_EMAIL)." };
  const limited = await authRateLimited("workspace");
  if (limited) return { error: limited };
  const note = String(form.get("note") ?? "").slice(0, 2000);
  const clients = await db.workspace.count({ where: { agencyId: workspace.id } });
  await sendEmail({
    to,
    subject: `Setup request: ${workspace.name}`,
    replyTo: user.email,
    text: `Agency: ${workspace.name} (${workspace.id})\nOwner: ${user.name ?? ""} <${user.email}>\nClients: ${clients}\n\n${note || "(no note)"}`,
  });
  return { ok: "Thanks! We'll email you within one business day to book your setup." };
}

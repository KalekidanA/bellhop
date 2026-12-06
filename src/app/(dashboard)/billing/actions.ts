"use server";

import { redactError } from "@/lib/ai/keys";
import { redirect } from "next/navigation";
import { requireRole, stepUpError } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import {
  createCheckoutSession,
  createPortalSession,
  createTopupCheckout,
  foundingConfigured,
  planConfigured,
  StripeError,
  switchSubscriptionPlan,
} from "@/lib/billing/stripe";
import { claimFoundingSlot, foundingLimit, releaseSlot } from "@/lib/billing/founding";
import { PLAN_LABEL, type PaidPlan } from "@/lib/plan";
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

const parsePlan = (v: FormDataEntryValue | null | undefined): PaidPlan => (v === "AGENCY" || v === "BUSINESS" ? v : "PRO");

/** New subscription → Checkout (founding price while places last); existing one → switch plan in place. */
export async function startCheckout(_?: FormState, form?: FormData): Promise<FormState> {
  const { workspace, user } = await requireRole("OWNER");
  const stepErr = await stepUpError();
  if (stepErr) return { error: stepErr };
  const plan = parsePlan(form?.get("plan"));
  if (workspace.agencyId) return { error: "This client is billed through its agency." };
  if (!planConfigured(plan)) return { error: "Billing isn't set up on this server yet." };

  if (workspace.plan !== "FREE" && workspace.stripeSubscriptionId) {
    if (workspace.plan === plan) return { ok: `You're already on ${PLAN_LABEL[plan]}.` };
    try {
      // Founding members move to the new plan's founding price, so they keep their status.
      await switchSubscriptionPlan({ subscriptionId: workspace.stripeSubscriptionId, target: plan, founding: workspace.founding });
    } catch (e) {
      return e instanceof StripeError ? { error: e.message } : failure(e);
    }
    revalidatePath("/billing");
    return { ok: `Switching to ${PLAN_LABEL[plan]}. It shows here as soon as Stripe confirms (a few seconds).` };
  }

  const claim = foundingConfigured(plan) ? await claimFoundingSlot(workspace.id, { limit: foundingLimit() }) : null;
  let url: string;
  try {
    ({ url } = await createCheckoutSession({
      plan,
      founding: claim?.ok ? { expiresAt: claim.expiresAt } : undefined,
      workspaceId: workspace.id,
      customerId: workspace.stripeCustomerId,
      email: user.email,
      successUrl: `${appUrl()}/billing?checkout=success`,
      cancelUrl: `${appUrl()}/billing?checkout=cancelled`,
    }));
  } catch (e) {
    if (claim?.ok) await releaseSlot(workspace.id).catch(() => {});
    return failure(e);
  }
  redirect(url);
}

export async function openPortal(): Promise<FormState> {
  const { workspace } = await requireRole("OWNER");
  const stepErr = await stepUpError();
  if (stepErr) return { error: stepErr };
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
  const stepErr = await stepUpError();
  if (stepErr) return { error: stepErr };
  const kind = form.get("kind") === "sms" ? "sms" : "ai";
  const agency = await agencyContextFor(workspace.id);
  if (!agency || agency.isClient) return { error: "Top-ups are part of the Business and Agency plans (bought from the agency workspace)." };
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
  if ((workspace.plan !== "AGENCY" && workspace.plan !== "BUSINESS") || workspace.agencyId) return { error: "Done-for-you setup is part of the Business and Agency plans." };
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
    text: `${PLAN_LABEL[workspace.plan]}: ${workspace.name} (${workspace.id})\nOwner: ${user.name ?? ""} <${user.email}>\nClients: ${clients}\n\n${note || "(no note)"}`,
  });
  return { ok: "Thanks! We'll email you within one business day to book your setup." };
}

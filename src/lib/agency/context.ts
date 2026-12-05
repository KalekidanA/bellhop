import { db } from "@/lib/db";
import { env, appUrl } from "@/lib/env";
import { clientActive, getPlanLimits } from "@/lib/plan";
import { linkEmail, sendEmail } from "@/lib/email";
import { redactError } from "@/lib/ai/keys";
import type { ProviderCredential } from "@/lib/ai/provider";
import { aiCaps, billingPeriod, PLATFORM_LIMITS, smsCap, usageAlertLevel } from "./quota";
import { claimAlert, quotaRow } from "./usage";

const agencySelect = {
  id: true,
  name: true,
  plan: true,
  planRenewsAt: true,
  agencyExtraClients: true,
  stripeCustomerId: true,
  brandName: true,
  brandLogoUrl: true,
  brandColor: true,
} as const;

export type AgencyContext = {
  agencyId: string;
  agency: { id: string; name: string; plan: "FREE" | "PRO" | "AGENCY"; planRenewsAt: Date | null; agencyExtraClients: number; stripeCustomerId: string | null; brandName: string | null; brandLogoUrl: string | null; brandColor: string | null };
  period: string;
  /** False for a client paused after a downgrade (beyond the plan's client limit). */
  active: boolean;
  isClient: boolean;
};

/** Number of clients of an agency created before this one (stable order). */
export async function olderClients(agencyId: string, client: { id: string; createdAt: Date }) {
  return db.workspace.count({
    where: { agencyId, OR: [{ createdAt: { lt: client.createdAt } }, { createdAt: client.createdAt, id: { lt: client.id } }] },
  });
}

/** The agency a workspace belongs to (itself, if it is the agency), only while that agency is on the Agency plan. */
export async function agencyContextFor(workspaceId: string, now = new Date()): Promise<AgencyContext | null> {
  const ws = await db.workspace.findUnique({
    where: { id: workspaceId },
    select: { ...agencySelect, agencyId: true, createdAt: true, agency: { select: agencySelect } },
  });
  if (!ws) return null;
  const agency = ws.agency ?? (ws.agencyId ? null : ws);
  if (!agency || agency.plan !== "AGENCY") return null;
  const isClient = !!ws.agency;
  const active = !isClient || clientActive(getPlanLimits(agency), agency.agencyExtraClients, await olderClients(agency.id, ws));
  return { agencyId: agency.id, agency, period: billingPeriod(agency.planRenewsAt, now).key, active, isClient };
}

export const platformAiConfigured = () => !!env().PLATFORM_OPENROUTER_KEY;

/** Bellhop's own OpenRouter key, pinned to the cheap model. Server-side only. */
export function platformCredential(): ProviderCredential {
  const apiKey = env().PLATFORM_OPENROUTER_KEY;
  if (!apiKey) throw new Error("PLATFORM_OPENROUTER_KEY is not set.");
  return { provider: "OPENROUTER", apiKey, chatModel: PLATFORM_LIMITS.model, embedModel: null };
}

/** Request fields that make OpenRouter report the real cost and refuse to route above our price ceiling. */
export const platformExtraBody = () => ({
  usage: { include: true },
  provider: { max_price: { prompt: PLATFORM_LIMITS.maxPrice.prompt, completion: PLATFORM_LIMITS.maxPrice.completion } },
});

async function ownerEmails(agencyId: string) {
  const owners = await db.membership.findMany({ where: { workspaceId: agencyId, role: "OWNER" }, select: { user: { select: { email: true } } } });
  return owners.map((o) => o.user.email);
}

async function emailOwners(agencyId: string, heading: string, body: string) {
  const mail = linkEmail({ heading, body, cta: "Open billing", url: `${appUrl()}/billing` });
  for (const to of await ownerEmails(agencyId)) {
    await sendEmail({ to, subject: heading, ...mail }).catch((e) => console.error("[usage-alert]", redactError(e)));
  }
}

/** After a Bellhop AI call: email the agency owner once at 80% of the period's included AI. */
export async function checkAiUsageAlerts(ctx: AgencyContext) {
  const row = await quotaRow(ctx.agencyId, ctx.period);
  const level = usageAlertLevel({ conversations: row.aiConversations, costMicros: row.aiCostMicros }, aiCaps(row.aiTopups));
  if (level >= 80 && (await claimAlert(ctx.agencyId, ctx.period, "aiAlert80At"))) {
    await emailOwners(
      ctx.agencyId,
      "80% of this month's included AI is used",
      "Your clients have used 80% of the Bellhop AI included this billing period. At 100%, clients with their own AI key switch to it automatically; the rest hand chats to your team until the period resets or you add a top-up.",
    );
  }
}

/** A reservation was refused: email the owner once with the top-up option. */
export async function onAiCapReached(ctx: AgencyContext) {
  if (!(await claimAlert(ctx.agencyId, ctx.period, "aiAlert100At"))) return;
  await emailOwners(
    ctx.agencyId,
    "This month's included AI is used up",
    "Bellhop AI has reached this period's limit. Clients with their own AI key now use it; other chats go to your team (Needs human). Add an AI top-up (+5,000 conversations / +$15 of AI for $25) on the billing page, or wait for your billing date.",
  );
}

export async function onSmsCapReached(ctx: { agencyId: string; period: string }) {
  if (!(await claimAlert(ctx.agencyId, ctx.period, "smsAlert100At"))) return;
  await emailOwners(
    ctx.agencyId,
    "This month's 300 texts are used",
    "SMS escalation alerts are paused until your billing date; alerts still arrive by email. Add +300 texts for $10 on the billing page.",
  );
}

export async function usageSummary(ctx: AgencyContext) {
  const row = await quotaRow(ctx.agencyId, ctx.period);
  return {
    period: billingPeriod(ctx.agency.planRenewsAt, new Date()),
    ai: { conversations: row.aiConversations, costMicros: row.aiCostMicros, caps: aiCaps(row.aiTopups), topups: row.aiTopups },
    sms: { used: row.smsUsed, cap: smsCap(row.smsTopups), topups: row.smsTopups },
  };
}

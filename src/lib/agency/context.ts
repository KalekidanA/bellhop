import { db } from "@/lib/db";
import { env, appUrl } from "@/lib/env";
import { clientActive, getPlanLimits } from "@/lib/plan";
import { linkEmail, sendEmail } from "@/lib/email";
import { redactError } from "@/lib/ai/keys";
import type { ProviderCredential } from "@/lib/ai/provider";
import { aiCaps, billingPeriod, includedQuota, PLATFORM_LIMITS, smsCap, usageAlertLevel, type AiAllowance } from "./quota";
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
  /** The usage pool: the agency workspace (for itself and its clients) or the Business workspace itself. */
  agencyId: string;
  /** The pool's plan allowance per period (before top-ups). */
  base: { ai: AiAllowance; sms: number };
  isBusiness: boolean;
  agency: { id: string; name: string; plan: "FREE" | "PRO" | "BUSINESS" | "AGENCY"; planRenewsAt: Date | null; agencyExtraClients: number; stripeCustomerId: string | null; brandName: string | null; brandLogoUrl: string | null; brandColor: string | null };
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

/**
 * The usage pool a workspace draws Bellhop-paid extras from: its agency (or itself, if it is the
 * agency) while on Agency, or itself while on Business. Null on Free/Pro.
 */
export async function agencyContextFor(workspaceId: string, now = new Date()): Promise<AgencyContext | null> {
  const ws = await db.workspace.findUnique({
    where: { id: workspaceId },
    select: { ...agencySelect, agencyId: true, createdAt: true, agency: { select: agencySelect } },
  });
  if (!ws) return null;
  const agency = ws.agency ?? (ws.agencyId ? null : ws);
  if (!agency || (agency.plan !== "AGENCY" && agency.plan !== "BUSINESS")) return null;
  const limits = getPlanLimits(agency);
  const isClient = !!ws.agency;
  // A Business workspace never has clients; a leftover agency link from a downgrade pauses them.
  const active = !isClient || clientActive(limits, agency.agencyExtraClients, await olderClients(agency.id, ws));
  return {
    agencyId: agency.id,
    base: includedQuota(limits),
    isBusiness: agency.plan === "BUSINESS",
    agency,
    period: billingPeriod(agency.planRenewsAt, now).key,
    active,
    isClient,
  };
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

/** After a Bellhop AI call: email the owner once at 80% of the period's included AI. */
export async function checkAiUsageAlerts(ctx: AgencyContext) {
  const row = await quotaRow(ctx.agencyId, ctx.period);
  const level = usageAlertLevel({ conversations: row.aiConversations, costMicros: row.aiCostMicros }, aiCaps(row.aiTopups, ctx.base.ai));
  if (level >= 80 && (await claimAlert(ctx.agencyId, ctx.period, "aiAlert80At"))) {
    await emailOwners(
      ctx.agencyId,
      "80% of this month's included AI is used",
      ctx.isBusiness
        ? "You have used 80% of the AI included this billing period. At 100%, your own AI key takes over automatically if you've connected one; otherwise chats go to your team until the period resets or you add a top-up."
        : "Your clients have used 80% of the AI included this billing period. At 100%, clients with their own AI key switch to it automatically; the rest hand chats to your team until the period resets or you add a top-up.",
    );
  }
}

/** A reservation was refused: email the owner once with the top-up option. */
export async function onAiCapReached(ctx: AgencyContext) {
  if (!(await claimAlert(ctx.agencyId, ctx.period, "aiAlert100At"))) return;
  await emailOwners(
    ctx.agencyId,
    "This month's included AI is used up",
    `The included AI has reached this period's limit. ${ctx.isBusiness ? "If you've connected your own AI key it now answers; otherwise chats" : "Clients with their own AI key now use it; other chats"} go to your team (Needs human). Add an AI top-up (+5,000 conversations / +$15 of AI for $25) on the billing page, or wait for your billing date.`,
  );
}

export async function onSmsCapReached(ctx: { agencyId: string; period: string; base: { sms: number } }) {
  if (!(await claimAlert(ctx.agencyId, ctx.period, "smsAlert100At"))) return;
  await emailOwners(
    ctx.agencyId,
    "This month's texts are used",
    `Your ${ctx.base.sms} included texts (plus any top-ups) are used, so SMS escalation alerts are paused until your billing date; alerts still arrive by email. Add +300 texts for $10 on the billing page.`,
  );
}

export async function usageSummary(ctx: AgencyContext) {
  const row = await quotaRow(ctx.agencyId, ctx.period);
  return {
    period: billingPeriod(ctx.agency.planRenewsAt, new Date()),
    ai: { conversations: row.aiConversations, costMicros: row.aiCostMicros, caps: aiCaps(row.aiTopups, ctx.base.ai), topups: row.aiTopups },
    sms: { used: row.smsUsed, cap: smsCap(row.smsTopups, ctx.base.sms), topups: row.smsTopups },
  };
}

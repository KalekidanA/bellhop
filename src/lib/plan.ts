import type { Plan } from "@/generated/prisma/enums";

export type PlanLimits = {
  widgets: number;
  knowledgePages: number;
  removeBadge: boolean;
  slackAlerts: boolean;
  /** Client workspaces included (Agency); extra paid seats add to this. */
  clientWorkspaces: number;
  whiteLabel: boolean;
  customHostnames: number;
  /** Bellhop-paid AI per billing period, pooled per agency (0 = BYOK only). */
  includedAiConversations: number;
  includedAiCostMicros: number;
  smsPerMonth: number;
  sendingDomainsPerClient: number;
  emailInboxesPerClient: number;
};

const NONE = {
  clientWorkspaces: 0,
  whiteLabel: false,
  customHostnames: 0,
  includedAiConversations: 0,
  includedAiCostMicros: 0,
  smsPerMonth: 0,
  sendingDomainsPerClient: 0,
  emailInboxesPerClient: 0,
};

const FREE: PlanLimits = { widgets: 1, knowledgePages: 20, removeBadge: false, slackAlerts: false, ...NONE };
const PRO: PlanLimits = { widgets: Infinity, knowledgePages: Infinity, removeBadge: true, slackAlerts: true, ...NONE };
/** One business, fully white-labelled, with smaller capped extras and no client workspaces. */
const BUSINESS: PlanLimits = {
  ...PRO,
  whiteLabel: true,
  customHostnames: 1,
  includedAiConversations: 1_500,
  includedAiCostMicros: 5_000_000,
  smsPerMonth: 100,
  sendingDomainsPerClient: 1,
  emailInboxesPerClient: 1,
};
const AGENCY: PlanLimits = {
  ...PRO,
  clientWorkspaces: 15,
  whiteLabel: true,
  customHostnames: 5,
  includedAiConversations: 5_000,
  includedAiCostMicros: 15_000_000,
  smsPerMonth: 300,
  sendingDomainsPerClient: 1,
  emailInboxesPerClient: 1,
};

const LIMITS: Record<Plan, PlanLimits> = { FREE, PRO, BUSINESS, AGENCY };

export const PLAN_LABEL: Record<Plan, string> = { FREE: "Free", PRO: "Pro", BUSINESS: "Business", AGENCY: "Agency" };
export const PAID_PLANS = ["PRO", "BUSINESS", "AGENCY"] as const;
export type PaidPlan = (typeof PAID_PLANS)[number];
export const isPaid = (plan: Plan): plan is PaidPlan => (PAID_PLANS as readonly string[]).includes(plan);

/** Monthly USD prices: regular and founding-member (first FOUNDING_LIMIT paying workspaces, locked while subscribed). */
export const PLAN_PRICE: Record<PaidPlan, { regular: number; founding: number }> = {
  PRO: { regular: 29, founding: 21 },
  BUSINESS: { regular: 89, founding: 72 },
  AGENCY: { regular: 249, founding: 199 },
};

/** Plans with Bellhop-paid extras (included AI, texts, white-label, own domains, reports, exports, setup). */
export const hasIncludedExtras = (plan: Plan) => getPlanLimits({ plan }).includedAiConversations > 0;

// The one place plan gating reads from. `plan` is kept in sync with Stripe by the billing webhook
// (client workspaces mirror their agency's plan).
export function getPlanLimits(workspace: { plan: Plan }): PlanLimits {
  return LIMITS[workspace.plan] ?? LIMITS.FREE;
}

/** Pages a source may still index, given pages already used by the workspace's other sources. */
export const remainingPages = (limits: PlanLimits, usedByOthers: number) =>
  Math.max(0, limits.knowledgePages - usedByOthers);

/** Whether another widget fits the plan. */
export const canAddWidget = (limits: PlanLimits, count: number) => count < limits.widgets;

/**
 * After a downgrade, only the oldest `limits.widgets` widgets keep serving; the rest pause (kept, not deleted).
 * `olderCount` = widgets in the workspace created before this one.
 */
export const widgetActive = (limits: PlanLimits, olderCount: number) => olderCount < limits.widgets;

/** Client workspaces an agency may run: included + paid extra seats (extras only count on Agency). */
export const clientLimit = (limits: PlanLimits, extraClients: number) =>
  limits.clientWorkspaces > 0 ? limits.clientWorkspaces + Math.max(0, extraClients) : 0;

export const canAddClient = (limits: PlanLimits, extraClients: number, count: number) => count < clientLimit(limits, extraClients);

/** Same pattern as widgets: the oldest clients within the limit keep running, the rest pause. */
export const clientActive = (limits: PlanLimits, extraClients: number, olderCount: number) =>
  olderCount < clientLimit(limits, extraClients);

export const canAddHostname = (limits: PlanLimits, count: number) => count < limits.customHostnames;

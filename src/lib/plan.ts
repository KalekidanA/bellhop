import type { Plan } from "@/generated/prisma/enums";

export type PlanLimits = {
  widgets: number;
  knowledgePages: number;
  removeBadge: boolean;
  slackAlerts: boolean;
};

const LIMITS: Record<Plan, PlanLimits> = {
  FREE: { widgets: 1, knowledgePages: 20, removeBadge: false, slackAlerts: false },
  PRO: { widgets: Infinity, knowledgePages: Infinity, removeBadge: true, slackAlerts: true },
};

// The one place plan gating reads from. `plan` is kept in sync with Stripe by the billing webhook.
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

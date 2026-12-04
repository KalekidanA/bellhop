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

// The one place plan gating reads from (Phase 7 adds billing state on top).
export function getPlanLimits(workspace: { plan: Plan }): PlanLimits {
  return LIMITS[workspace.plan] ?? LIMITS.FREE;
}

/** Pages a source may still index, given pages already used by the workspace's other sources. */
export const remainingPages = (limits: PlanLimits, usedByOthers: number) =>
  Math.max(0, limits.knowledgePages - usedByOthers);

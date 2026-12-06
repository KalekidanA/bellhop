import type { Plan } from "@/generated/prisma/enums";
import { PLAN_LABEL } from "@/lib/plan";

type YesNo = "yes" | "no";
export type FitAnswers = { clients?: YesNo; aiIncluded?: YesNo; branding?: YesNo };

/** The "Which plan fits me?" questions (query keys used by the no-JS form). */
export const FIT_QUESTIONS = [
  { key: "clients", param: "clients", text: "Do you manage websites for clients?" },
  { key: "aiIncluded", param: "ai", text: "Do you want AI included, without setting anything up?" },
  { key: "branding", param: "brand", text: "Do you need your own branding and emails?" },
] as const;

/** One plan and a one-sentence why. */
export function recommendPlan(a: FitAnswers): { plan: Plan; why: string } {
  if (a.clients === "yes") return { plan: "AGENCY", why: "Agency lets you run a separate chat for each client, all on one bill and under your own brand." };
  if (a.aiIncluded === "yes")
    return { plan: "BUSINESS", why: "Business comes with AI already included, so there's no AI account or key to set up." };
  if (a.branding === "yes")
    return { plan: "BUSINESS", why: "Business shows only your name to visitors and sends emails from your own address." };
  return { plan: "FREE", why: "Free is all you need to start, and Pro removes the Ostel badge whenever you're ready." };
}

const yesNo = (v: unknown): YesNo | undefined => (v === "yes" || v === "no" ? v : undefined);

export function parseFitAnswers(sp: Record<string, string | string[] | undefined>): FitAnswers | null {
  const a: FitAnswers = { clients: yesNo(sp.clients), aiIncluded: yesNo(sp.ai), branding: yesNo(sp.brand) };
  return a.clients || a.aiIncluded || a.branding ? a : null;
}

const PLANS: readonly Plan[] = ["FREE", "PRO", "BUSINESS", "AGENCY"];

export function parsePlanParam(v: unknown): Plan | null {
  if (typeof v !== "string") return null;
  const up = v.trim().toUpperCase();
  return (PLANS as readonly string[]).includes(up) ? (up as Plan) : null;
}

export function signupPlanNote(plan: Plan | null) {
  if (!plan) return null;
  if (plan === "FREE") return "You're starting on Free. No card needed.";
  return `You'll start free and can upgrade to ${PLAN_LABEL[plan]} in one click after setup.`;
}

/** Where signup lands: /welcome, carrying the picked plan and the site tried in the landing demo. */
export function afterSignupPath(plan: Plan | null, site?: string | null) {
  const q = new URLSearchParams();
  if (plan) q.set("plan", plan);
  if (site) q.set("site", site);
  const qs = q.toString();
  return qs ? `/welcome?${qs}` : "/welcome";
}

/** Plan order, for "already on this plan or above". */
export const planRank = (p: Plan) => PLANS.indexOf(p);

import { PLAN_PRICE, type PaidPlan } from "@/lib/plan";

/** Plan copy shared by the landing and billing pages. Order everywhere: Free / Pro / Business / Agency. */
export const PLAN_FEATURES: Record<"FREE" | PaidPlan, string[]> = {
  FREE: ["Unlimited seats", "1 widget", "Up to 20 knowledge pages", "Unlimited AI answers on your key", "Email + webhook alerts", "“Powered by Bellhop” badge"],
  PRO: ["Unlimited seats", "Unlimited widgets", "Unlimited knowledge pages", "Unlimited AI answers on your key", "Remove the badge, custom branding", "Slack + priority email alerts"],
  BUSINESS: [
    "Everything in Pro",
    "AI included, no key needed: up to 1,500 conversations/month (or $5 of AI, whichever comes first), then your own key or a top-up",
    "100 SMS escalation texts/month",
    "Support email inbox + your own sending domain",
    "Full white-label and your own domain for the widget",
    "Monthly report email, CSV exports, done-for-you setup",
  ],
  AGENCY: [
    "Everything in Business",
    "15 client workspaces on one bill (+$9/mo per extra client)",
    "Up to 5,000 AI conversations/month included (or $15 of AI, whichever comes first), pooled across clients, then their own key or a top-up",
    "300 SMS escalation texts/month",
    "Your brand, up to 5 domains and a branded client login",
    "Email inbox + sending domain per client, monthly client reports",
  ],
};

export const PLAN_BLURB: Record<PaidPlan, string> = {
  PRO: "For one team on its own AI key.",
  BUSINESS: "One business, AI included, fully yours.",
  AGENCY: "Run support for your clients.",
};

export const price = (plan: PaidPlan, founding = false) => `$${founding ? PLAN_PRICE[plan].founding : PLAN_PRICE[plan].regular}`;

import { getPlanLimits, PLAN_PRICE, type PaidPlan } from "@/lib/plan";
import type { Plan } from "@/generated/prisma/enums";

const n = (x: number) => x.toLocaleString("en-US");

/** Included AI is shown to customers only in AI credits (never dollars or tokens). */
export const creditsLabel = (credits: number) => `${n(credits)} AI credits/month`;
/** The one sentence shown wherever the included AI is mentioned. */
export const creditsNote = (credits: number) => `${creditsLabel(credits)} — about ${n(credits)} chats. Longer chats use a little more.`;
export const creditsUsed = (used: number, cap: number) => `${n(used)} of ${n(cap)} AI credits used`;
export const AI_TOPUP_LABEL = "+3,000 AI credits for $25";

/** The 80% and used-up emails to the owner of a Business workspace or an agency. */
export function aiAlertEmail(o: { level: 80 | 100; isBusiness: boolean; credits: number; reset: string }) {
  if (o.level === 80)
    return {
      subject: "You've used 80% of this month's AI credits",
      body: `${o.isBusiness ? "You've" : "Your clients' chats have"} used 80% of this month's AI credits. They start fresh on ${o.reset}.

${creditsNote(o.credits)}

Nothing breaks when they run out: visitors are simply connected with your team. If you'd rather the AI keep answering, you can add a top-up or connect your own AI key at any time.`,
    };
  return {
    subject: "This month's AI credits are used up",
    body: `${o.isBusiness ? "Your" : "Your clients'"} AI credits for this month are used up. Your website chat still works: visitors now see "Let me connect you with the team", and their messages wait for you in the inbox${o.isBusiness ? "" : " (clients with their own AI key keep getting AI answers)"}.

You have three options:`,
    options: [
      { text: `Add a top-up: ${AI_TOPUP_LABEL}, ready in a minute.`, path: "/billing#ai-allowance" },
      { text: `Connect your own AI key${o.isBusiness ? "" : " in a client's workspace"}, so it answers until your credits reset.`, path: "/ai-key" },
      { text: `Or do nothing and wait: your credits start fresh on ${o.reset}.` },
    ] as { text: string; path?: string }[],
  };
}

/** "December 14" (billing dates are UTC). */
export const resetDate = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

const credits = (plan: Plan) => creditsLabel(getPlanLimits({ plan }).includedAiCredits);

/** Plan cards in everyday words, shared by the landing page, Billing and upgrade prompts. Order: Free / Pro / Business / Agency. */
export const PLAN_CARDS: Record<Plan, { bestFor: string; bullets: string[] }> = {
  FREE: {
    bestFor: "Trying Ostel on one website, no card needed.",
    bullets: [
      "A chat on 1 website",
      "Answers from up to 20 pages of your site",
      "Uses your own AI key (you pay the AI service directly, often cents a day)",
      "As many team members as you like",
      "An email when a visitor needs a person",
      "Shows a small “Powered by Ostel” badge",
    ],
  },
  PRO: {
    bestFor: "A small business that already has an AI key and wants its own look.",
    bullets: [
      "Chat on as many websites as you like",
      "Ostel reads your whole site, no page limit",
      "Unlimited answers on your own AI key",
      "No Ostel badge, your own colors",
      "Alerts in Slack and by priority email",
      "As many team members as you like",
    ],
  },
  BUSINESS: {
    bestFor: "One business that wants AI included and everything under its own name.",
    bullets: [
      "Everything in Pro",
      `AI included, nothing to set up: ${credits("BUSINESS")} (about one chat each)`,
      "Text alerts to your phone (100 a month)",
      "A support email inbox, and emails sent from your own address",
      "Only your brand is shown, on your own web address",
      "A monthly report by email, and we help you set up",
    ],
  },
  AGENCY: {
    bestFor: "Agencies and freelancers who run website chat for clients.",
    bullets: [
      "Everything in Business",
      "15 client workspaces on one bill (+$9 a month per extra client)",
      `AI included: ${credits("AGENCY")}, shared by all clients`,
      "Your brand on every client's chat, emails and login page",
      "Up to 5 web addresses of your own",
      "300 text alerts a month and a monthly report per client",
    ],
  },
};

/** "What do these mean?" — one sentence each. */
export const PLAN_TERMS: { term: string; meaning: string }[] = [
  { term: "Team seats", meaning: "Logins for the people who answer chats; every plan lets you add as many as you like for free." },
  { term: "Knowledge pages", meaning: "The pages of your website (or files you upload) that Ostel reads so the AI can answer from them." },
  { term: "AI key", meaning: "A password-like code from an AI company (like OpenAI) that lets Ostel use your AI account, which bills you directly." },
  { term: "AI credits", meaning: "1 credit ≈ 1 typical chat. Very long or complex chats use 2–3. ≈ 20 million tokens of AI processing a month on Business." },
  { term: "Badge", meaning: "A small “Powered by Ostel” link at the bottom of the chat on the Free plan." },
  { term: "White-label", meaning: "Your visitors see only your name and logo, never Ostel's." },
  { term: "Sending domain", meaning: "Emails to your visitors come from your own address (like help@yourshop.com) instead of ours." },
  { term: "Custom domain", meaning: "The chat and login run on your own web address (like chat.yourshop.com)." },
  { term: "Escalation texts", meaning: "A text message to your phone when a visitor asks for a real person." },
  { term: "Client workspaces", meaning: "A separate space for each client's website, with its own chats, answers and logins." },
];

export const price = (plan: PaidPlan, founding = false) => `$${founding ? PLAN_PRICE[plan].founding : PLAN_PRICE[plan].regular}`;

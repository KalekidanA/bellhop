import { getPlanLimits, PLAN_PRICE, type PaidPlan } from "@/lib/plan";
import type { Plan } from "@/generated/prisma/enums";

/** The one sentence shown wherever the AI allowance is mentioned. */
export const allowanceNote = (chats: number) =>
  `About ${chats.toLocaleString("en-US")} typical chats a month. Very long chats or automated/bulk use count more, so heavy use can reach the allowance sooner.`;

/** "December 14" (billing dates are UTC). */
export const resetDate = (d: Date) => d.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

const chats = (plan: Plan) => getPlanLimits({ plan }).includedAiConversations.toLocaleString("en-US");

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
      `AI included, nothing to set up: about ${chats("BUSINESS")} typical chats a month`,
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
      `AI included: about ${chats("AGENCY")} typical chats a month, shared by all clients`,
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
  { term: "AI allowance", meaning: "On Business and Agency, AI that's paid for by us each month, so you don't need an AI key at all." },
  { term: "Badge", meaning: "A small “Powered by Ostel” link at the bottom of the chat on the Free plan." },
  { term: "White-label", meaning: "Your visitors see only your name and logo, never Ostel's." },
  { term: "Sending domain", meaning: "Emails to your visitors come from your own address (like help@yourshop.com) instead of ours." },
  { term: "Custom domain", meaning: "The chat and login run on your own web address (like chat.yourshop.com)." },
  { term: "Escalation texts", meaning: "A text message to your phone when a visitor asks for a real person." },
  { term: "Client workspaces", meaning: "A separate space for each client's website, with its own chats, answers and logins." },
];

export const price = (plan: PaidPlan, founding = false) => `$${founding ? PLAN_PRICE[plan].founding : PLAN_PRICE[plan].regular}`;

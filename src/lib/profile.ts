import type { Plan } from "@/generated/prisma/enums";
import { parsePlanParam, planRank } from "@/lib/plan-fit";

export const BUSINESS_CATEGORIES = [
  { value: "shop", label: "Shop or online store", greeting: "Hi! Looking for something? Ask me about products, shipping or returns." },
  { value: "restaurant", label: "Restaurant or café", greeting: "Hi! Ask me about our menu, opening hours or booking a table." },
  { value: "health", label: "Health or wellness", greeting: "Hi! Ask me about our services, prices or how to book a visit." },
  { value: "beauty", label: "Beauty, salon or spa", greeting: "Hi! Ask me about treatments, prices or booking an appointment." },
  { value: "home", label: "Home services (cleaning, repairs…)", greeting: "Hi! Tell me what you need done and I'll help with prices and booking." },
  { value: "professional", label: "Professional services (legal, accounting…)", greeting: "Hi! Ask me about our services, fees or how to get started." },
  { value: "real_estate", label: "Real estate", greeting: "Hi! Ask me about listings, viewings or selling your home." },
  { value: "fitness", label: "Gym, fitness or yoga", greeting: "Hi! Ask me about classes, memberships or your first visit." },
  { value: "education", label: "Education, classes or coaching", greeting: "Hi! Ask me about classes, schedules or how to sign up." },
  { value: "software", label: "Software or app", greeting: "Hi! Ask me anything about the product, pricing or getting set up." },
  { value: "agency", label: "Agency running websites for clients", greeting: "Hi! Ask me about our services or how we can help your business." },
  { value: "nonprofit", label: "Nonprofit or community group", greeting: "Hi! Ask me about what we do, events or how to get involved." },
  { value: "other", label: "Something else", greeting: "Hi! How can we help today?" },
] as const;

export const TEAM_SIZES = [
  { value: "just_me", label: "Just me" },
  { value: "2-5", label: "2–5 people" },
  { value: "6-20", label: "6–20 people" },
  { value: "20+", label: "More than 20" },
] as const;

export const VISITOR_RANGES = [
  { value: "unknown", label: "I don't know" },
  { value: "<1k", label: "Fewer than 1,000" },
  { value: "1k-10k", label: "1,000–10,000" },
  { value: "10k-50k", label: "10,000–50,000" },
  { value: "50k+", label: "More than 50,000" },
] as const;

export const AI_USE = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "not_sure", label: "Not sure" },
] as const;

const pick = <T extends readonly { value: string }[]>(list: T, v: unknown) =>
  list.find((x) => x.value === v)?.value as T[number]["value"] | undefined;

/** Website as typed ("example.com") → https URL, or undefined if it isn't one. */
function normalizeWebsite(v: unknown) {
  if (typeof v !== "string" || !v.trim() || v.length > 300) return undefined;
  const raw = v.trim();
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".") || /\s/.test(raw)) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

export type WorkspaceProfile = Partial<{
  website: string;
  category: (typeof BUSINESS_CATEGORIES)[number]["value"];
  teamSize: (typeof TEAM_SIZES)[number]["value"];
  visitors: (typeof VISITOR_RANGES)[number]["value"];
  usesAi: (typeof AI_USE)[number]["value"];
  pickedPlan: Plan;
}>;

/** Keeps only known answers (everything is optional). `plan` is the plan picked on the pricing page. */
export function parseProfile(input: Record<string, unknown>): WorkspaceProfile {
  const out = {
    website: normalizeWebsite(input.website),
    category: pick(BUSINESS_CATEGORIES, input.category),
    teamSize: pick(TEAM_SIZES, input.teamSize),
    visitors: pick(VISITOR_RANGES, input.visitors),
    usesAi: pick(AI_USE, input.usesAi),
    pickedPlan: parsePlanParam(input.pickedPlan ?? input.plan) ?? undefined,
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) as WorkspaceProfile;
}

/** Reads the stored JSON back (anything unexpected is dropped). */
export const readProfile = (json: unknown): WorkspaceProfile =>
  json && typeof json === "object" && !Array.isArray(json) ? parseProfile(json as Record<string, unknown>) : {};

/** A gentle plan suggestion from the profile, or null when their current plan already fits. */
export function suggestPlanForProfile(p: WorkspaceProfile, current: Plan = "FREE"): { plan: Plan; why: string } | null {
  let s: { plan: Plan; why: string } | null = null;
  if (p.category === "agency") s = { plan: "AGENCY", why: "You run websites for clients, so Agency gives each client their own chat, all on one bill." };
  else if (p.visitors === "50k+") s = { plan: "BUSINESS", why: "With this many visitors, Business saves you work: AI is included and long chats are covered." };
  else if (p.usesAi === "no" || p.usesAi === "not_sure")
    s = { plan: "BUSINESS", why: "Business comes with AI included, so you don't need to sign up for an AI service." };
  return s && planRank(s.plan) > planRank(current) ? s : null;
}

export const starterGreeting = (category: string | undefined) =>
  BUSINESS_CATEGORIES.find((c) => c.value === category)?.greeting ?? "Hi! How can we help today?";

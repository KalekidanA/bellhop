/** Industry starters: a greeting, a tone for the AI and 3–4 tap-to-ask buttons, picked from the business type. */
export type Starter = { id: string; label: string; greeting: string; systemPrompt: string; quickQuestions: string[] };

export const DEFAULT_GREETING = "Hi! How can we help today?";
export const MAX_QUICK_QUESTIONS = 4;
export const MAX_QUICK_QUESTION_CHARS = 80;

const warm = "Be warm, brief and plain-spoken, like a friendly person at the front desk.";

export const STARTERS: Starter[] = [
  {
    id: "restaurant",
    label: "Restaurant or café",
    greeting: "Hi! Hungry? Ask me about the menu, opening hours or booking a table.",
    systemPrompt: `${warm} Mention opening hours and how to book when it helps. For allergies, suggest checking with the staff.`,
    quickQuestions: ["What are your opening hours?", "Can I book a table?", "Do you have vegetarian options?", "Do you deliver?"],
  },
  {
    id: "salon",
    label: "Salon or spa",
    greeting: "Hi! Ask me about treatments, prices or booking an appointment.",
    systemPrompt: `${warm} Help people pick a treatment and book. Keep it relaxed and welcoming.`,
    quickQuestions: ["How much is a haircut?", "How do I book an appointment?", "What treatments do you offer?", "What's your cancellation policy?"],
  },
  {
    id: "home_services",
    label: "Contractor or home services",
    greeting: "Hi! Tell me what needs doing and I'll help with prices and booking.",
    systemPrompt: `${warm} Ask what the job is and where, then explain how to get a quote. Never promise a price that isn't on the website.`,
    quickQuestions: ["Can I get a free quote?", "Which areas do you cover?", "How soon can you come out?", "Are you licensed and insured?"],
  },
  {
    id: "online_store",
    label: "Online store",
    greeting: "Hi! Looking for something? Ask me about products, shipping or returns.",
    systemPrompt: `${warm} Help shoppers find the right product. Be clear about shipping times and the returns policy.`,
    quickQuestions: ["How long does shipping take?", "What's your return policy?", "Do you ship internationally?", "How do I track my order?"],
  },
  {
    id: "clinic",
    label: "Clinic or dental office",
    greeting: "Hi! Ask me about appointments, services or insurance.",
    systemPrompt: `${warm} Be calm and reassuring. Never give medical advice; for anything about symptoms or emergencies, suggest calling the clinic or emergency services.`,
    quickQuestions: ["How do I book an appointment?", "Do you take my insurance?", "Are you taking new patients?", "What are your opening hours?"],
  },
  {
    id: "law_accounting",
    label: "Law or accounting firm",
    greeting: "Hi! Ask me about our services, fees or how to get started.",
    systemPrompt: `${warm} Be professional and clear. Never give legal or tax advice; offer a consultation with the team instead.`,
    quickQuestions: ["How much does a consultation cost?", "What services do you offer?", "How do I get started?", "Do you offer a free first call?"],
  },
  {
    id: "real_estate",
    label: "Real estate",
    greeting: "Hi! Buying, selling or renting? Ask me about listings and viewings.",
    systemPrompt: `${warm} Help people find listings and book viewings. Offer to connect them with an agent for anything specific.`,
    quickQuestions: ["How do I book a viewing?", "What's my home worth?", "Which areas do you cover?", "What are your fees for selling?"],
  },
  {
    id: "fitness",
    label: "Gym, fitness or yoga",
    greeting: "Hi! Ask me about classes, memberships or your first visit.",
    systemPrompt: `${warm} Be upbeat and encouraging, especially with beginners.`,
    quickQuestions: ["How much is a membership?", "What's the class schedule?", "Can I try a free class?", "Do I need to bring anything?"],
  },
  {
    id: "education",
    label: "Education or coaching",
    greeting: "Hi! Ask me about classes, schedules or how to sign up.",
    systemPrompt: `${warm} Be patient and encouraging. Help people find the right class or program.`,
    quickQuestions: ["How do I sign up?", "How much does it cost?", "When does the next class start?", "Is it online or in person?"],
  },
  {
    id: "software",
    label: "Software or app",
    greeting: "Hi! Ask me anything about the product, pricing or getting set up.",
    systemPrompt: `${warm} Give short, step-by-step answers and link to the relevant page.`,
    quickQuestions: ["How much does it cost?", "Is there a free trial?", "How do I get started?", "How do I cancel?"],
  },
  {
    id: "other",
    label: "Something else",
    greeting: DEFAULT_GREETING,
    systemPrompt: warm,
    quickQuestions: ["What do you offer?", "How much does it cost?", "How can I contact you?"],
  },
];

const CATEGORY_TO_STARTER: Record<string, string> = {
  shop: "online_store",
  restaurant: "restaurant",
  health: "clinic",
  beauty: "salon",
  home: "home_services",
  professional: "law_accounting",
  real_estate: "real_estate",
  fitness: "fitness",
  education: "education",
  software: "software",
};

export const getStarter = (id: string | null | undefined) => STARTERS.find((s) => s.id === id) ?? null;

/** The starter for a /welcome business category ("Something else", agencies and unknowns get the general one). */
export const starterForCategory = (category: string | undefined) => getStarter(CATEGORY_TO_STARTER[category ?? ""] ?? "other")!;

/** One question per line → up to 4 distinct, non-empty questions of at most 80 characters. */
export function parseQuickQuestions(raw: string | string[]): string[] {
  const lines = (Array.isArray(raw) ? raw : raw.split(/\r?\n/)).map((l) => l.replace(/\s+/g, " ").trim().slice(0, MAX_QUICK_QUESTION_CHARS)).filter(Boolean);
  return [...new Set(lines)].slice(0, MAX_QUICK_QUESTIONS);
}

type WidgetText = { greeting: string; systemPrompt: string | null; quickQuestions: string[] };

/**
 * The widget fields a starter sets. "replace" (picked on the Widget page) overwrites all three;
 * "suggest" (from /welcome) only fills what the owner hasn't written yet.
 */
export function applyStarter(widget: WidgetText, starter: Starter, mode: "suggest" | "replace"): WidgetText & { starter: string } {
  if (mode === "replace") return { greeting: starter.greeting, systemPrompt: starter.systemPrompt, quickQuestions: [...starter.quickQuestions], starter: starter.id };
  return {
    greeting: widget.greeting === DEFAULT_GREETING ? starter.greeting : widget.greeting,
    systemPrompt: widget.systemPrompt?.trim() ? widget.systemPrompt : starter.systemPrompt,
    quickQuestions: widget.quickQuestions.length ? widget.quickQuestions : [...starter.quickQuestions],
    starter: starter.id,
  };
}

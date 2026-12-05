import type { Plan } from "@/generated/prisma/enums";

export type ChecklistFacts = {
  aiConnected: boolean;
  knowledge: boolean;
  customized: boolean;
  installed: boolean;
  team: boolean;
  supportEmail: boolean;
  sendingDomain: boolean;
  clients: boolean;
  clientBrand: boolean;
};

export type ChecklistStep = {
  key: string;
  title: string;
  body: string;
  href: string;
  cta: string;
  done: boolean;
  optional?: boolean;
  learn: { what: string; why: string; time: string };
};

type Def = Omit<ChecklistStep, "done">;

const STEPS = {
  ai: {
    key: "ai",
    title: "Connect AI",
    body: "Ostel needs an AI service to write answers. We'll walk you through it.",
    href: "/ai-key",
    cta: "Connect AI",
    learn: {
      what: "You link an AI service (like OpenAI or OpenRouter) to Ostel. It's the brain that writes the answers.",
      why: "Without it, every question waits for a person. With it, most questions get answered right away, day or night.",
      time: "~3 min",
    },
  },
  ai_included: {
    key: "ai_included",
    title: "AI is included",
    body: "Your plan comes with AI built in. Nothing to set up.",
    href: "/billing#ai-allowance",
    cta: "See AI credits",
    learn: {
      what: "Your plan includes AI credits each month, paid for by us. 1 credit is about 1 chat.",
      why: "You don't need an AI account or key. If you ever run out, chats simply go to your team.",
      time: "Done for you",
    },
  },
  client: {
    key: "client",
    title: "Add your first client",
    body: "Each client gets their own chat, knowledge and inbox.",
    href: "/agency#clients",
    cta: "Add client",
    learn: {
      what: "A client workspace is a separate space for one of your clients' websites.",
      why: "It keeps each client's chats and answers apart, and you can let your client log in to see only theirs.",
      time: "~2 min",
    },
  },
  knowledge: {
    key: "knowledge",
    title: "Add your website",
    body: "Ostel reads your pages so answers come from your own words.",
    href: "/knowledge",
    cta: "Add website",
    learn: {
      what: "You paste your website address and Ostel reads your pages (like FAQs, prices and opening hours).",
      why: "The AI only answers from what's on your site, so it doesn't make things up.",
      time: "~2 min (reading can take a few more minutes in the background)",
    },
  },
  widget: {
    key: "widget",
    title: "Make the chat look like you",
    body: "Pick a color, a name and a friendly greeting.",
    href: "/widget",
    cta: "Customize",
    learn: {
      what: "You choose how the chat bubble on your site looks and what it says first.",
      why: "A chat that matches your brand feels trustworthy, so more visitors use it.",
      time: "~2 min",
    },
  },
  install: {
    key: "install",
    title: "Put it on your site",
    body: "Copy one line of code into your website. We show you how for your site builder.",
    href: "/widget#install",
    cta: "Get the code",
    learn: {
      what: "You add one short line of code to your website. It makes the chat bubble appear on every page.",
      why: "This is what puts Ostel in front of your visitors. This step is done when the first visitor writes in.",
      time: "~5 min",
    },
  },
  support_email: {
    key: "support_email",
    title: "Set up your support email",
    body: "Emails to your support address land in the same inbox as chats.",
    href: "/agency#support-inbox",
    cta: "Set up",
    learn: {
      what: "You get a special address and forward your support email to it.",
      why: "Chats and emails end up in one place, and the AI can answer emails too.",
      time: "~5 min",
    },
  },
  sending_domain: {
    key: "sending_domain",
    title: "Send emails from your own domain",
    body: "Optional: emails to visitors come from your address, not ours.",
    href: "/agency#sending-domain",
    cta: "Set up",
    optional: true,
    learn: {
      what: "Your domain is the part of your email after the @. You add a few settings where your domain is managed.",
      why: "Emails from your own address look professional and are less likely to land in spam.",
      time: "~10 min",
    },
  },
  client_brand: {
    key: "client_brand",
    title: "Brand your client login",
    body: "Your logo, colors and name, so clients see your brand, not ours.",
    href: "/agency#brand",
    cta: "Add brand",
    learn: {
      what: "You add your logo, colors and business name.",
      why: "Your clients see your brand on their chat, their emails and their login page.",
      time: "~3 min",
    },
  },
  team: {
    key: "team",
    title: "Invite your team",
    body: "Bring everyone who answers customers. Seats are unlimited.",
    href: "/team",
    cta: "Invite",
    learn: {
      what: "You send an email invite to coworkers so they can answer chats too.",
      why: "When the AI hands a chat to a person, more people means faster replies. Every seat is free.",
      time: "~1 min",
    },
  },
} satisfies Record<string, Def>;

type Key = keyof typeof STEPS;

/** Which steps each plan shows, in order. AI-included plans skip "Connect AI". */
export function checklistSteps(plan: Plan, f: ChecklistFacts, opts: { isClient?: boolean } = {}): ChecklistStep[] {
  let keys: Key[];
  if (opts.isClient) keys = ["ai_included", "knowledge", "widget", "install", "team"];
  else if (plan === "AGENCY") keys = ["ai_included", "client", "knowledge", "widget", "install", "client_brand", "team"];
  else if (plan === "BUSINESS") keys = ["ai_included", "knowledge", "widget", "install", "support_email", "sending_domain", "team"];
  else keys = ["ai", "knowledge", "widget", "install", "team"];
  const done: Record<Key, boolean> = {
    ai: f.aiConnected,
    ai_included: true,
    client: f.clients,
    knowledge: f.knowledge,
    widget: f.customized,
    install: f.installed,
    support_email: f.supportEmail,
    sending_domain: f.sendingDomain,
    client_brand: f.clientBrand,
    team: f.team,
  };
  return keys.map((k) => ({ ...(STEPS[k] as Def), done: done[k] }));
}

/** Copy-paste install help for common site builders. `{snippet}` is the script tag. */
export const INSTALL_GUIDES = [
  {
    name: "WordPress",
    steps: [
      "In your WordPress dashboard, go to Plugins → Add New and install “WPCode” (free).",
      "Open Code Snippets → Header & Footer.",
      "Paste the code into the Footer box and click Save.",
    ],
  },
  {
    name: "Wix",
    steps: ["Open your site's Dashboard → Settings → Custom Code (under Advanced).", "Click “+ Add Custom Code”, paste the code, choose “All pages” and “Body – end”.", "Click Apply."],
  },
  {
    name: "Squarespace",
    steps: ["Go to Settings → Advanced → Code Injection.", "Paste the code into the Footer box.", "Click Save."],
  },
  {
    name: "Shopify",
    steps: [
      "Go to Online Store → Themes, click the “…” button next to your theme, then Edit code.",
      "Open theme.liquid (under Layout).",
      "Paste the code just above </body> and click Save.",
    ],
  },
  {
    name: "Webflow",
    steps: ["Open Site settings → Custom code.", "Paste the code into the Footer code box.", "Click Save, then Publish your site."],
  },
  {
    name: "Plain HTML",
    steps: ["Open each page's HTML file (or your shared footer).", "Paste the code just above the closing </body> tag.", "Save and upload the files as usual."],
  },
] as const;

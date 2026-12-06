import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  APP_URL: z.string().url().default("http://localhost:3000"),
  ENCRYPTION_KEY: z.string().optional(),
  SESSION_SECRET: z.string().min(16),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  STRIPE_PRICE_PRO: z.string().optional(),
  STRIPE_PRICE_BUSINESS: z.string().optional(),
  STRIPE_PRICE_AGENCY: z.string().optional(),
  STRIPE_PRICE_PRO_FOUNDING: z.string().optional(),
  STRIPE_PRICE_BUSINESS_FOUNDING: z.string().optional(),
  STRIPE_PRICE_AGENCY_FOUNDING: z.string().optional(),
  /** Founding-member places (first N paying workspaces). */
  FOUNDING_LIMIT: z.coerce.number().int().min(0).default(100),
  STRIPE_PRICE_AGENCY_EXTRA_CLIENT: z.string().optional(),
  STRIPE_PRICE_AI_TOPUP: z.string().optional(),
  STRIPE_PRICE_SMS_TOPUP: z.string().optional(),
  PLATFORM_OPENROUTER_KEY: z.string().optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_FROM: z.string().optional(),
  CLOUDFLARE_API_TOKEN: z.string().optional(),
  CLOUDFLARE_ZONE_ID: z.string().optional(),
  /** CNAME target clients point their custom hostnames at (Cloudflare for SaaS fallback origin). */
  CUSTOM_HOSTNAME_TARGET: z.string().optional(),
  SUPPORT_EMAIL: z.string().optional(),
  /** Domain receiving the email channel (Resend inbound), e.g. in.ostel.thalorlabs.app. */
  INBOUND_EMAIL_DOMAIN: z.string().optional(),
  RESEND_WEBHOOK_SECRET: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().default("Ostel <hello@ostel.thalorlabs.app>"),
  DEMO_WIDGET_KEY: z.string().optional(),
  /** Landing "Try it on your website" demo: global AI spend cap per UTC day (USD, default 1.00). Read by src/lib/demo/limits.ts. */
  DEMO_DAILY_BUDGET_USD: z.string().optional(),
  /** Web Push (PWA phone inbox). Generate with `node scripts/vapid-keys.mjs`. All three or none. */
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

let cached: z.infer<typeof schema> | undefined;

export function env() {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const fields = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
      throw new Error(`Invalid environment variables: ${fields}`);
    }
    cached = parsed.data;
  }
  return cached;
}

export const appUrl = () => env().APP_URL.replace(/\/$/, "");

/** Launch-blocking misconfigurations (errors) and missing optional services (warnings), checked at boot in production. */
export function productionEnvProblems(source: Record<string, string | undefined> = process.env) {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!source.DATABASE_URL) errors.push("DATABASE_URL is not set.");
  let app: URL | undefined;
  try {
    app = new URL(source.APP_URL ?? "");
  } catch {}
  if (!app) errors.push("APP_URL is not set (links in emails, Stripe redirects and the widget snippet use it).");
  else if (app.protocol !== "https:" || ["localhost", "127.0.0.1"].includes(app.hostname)) errors.push(`APP_URL must be the public https URL, got ${app.origin}.`);
  if (Buffer.from(source.ENCRYPTION_KEY ?? "", "base64").length !== 32) errors.push("ENCRYPTION_KEY must be 32 random bytes, base64 (openssl rand -base64 32).");
  if ((source.SESSION_SECRET ?? "").length < 32) errors.push("SESSION_SECRET must be at least 32 characters (openssl rand -base64 48).");
  if (source.ALLOW_PRIVATE_CRAWL === "1") errors.push("ALLOW_PRIVATE_CRAWL is for local tests only; unset it.");
  const fakes = Object.keys(source).filter((k) => k.startsWith("OSTEL_FAKE_") && source[k]);
  if (fakes.length) errors.push(`${fakes.join(", ")} ${fakes.length === 1 ? "is" : "are"} for local tests only; unset ${fakes.length === 1 ? "it" : "them"}.`);
  if (!source.RESEND_API_KEY) warnings.push("RESEND_API_KEY is not set: magic links, invites and email alerts will fail.");
  const stripe = ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_PRICE_PRO"].filter((k) => !source[k]);
  if (stripe.length) warnings.push(`${stripe.join(", ")} not set: upgrades to Pro are unavailable.`);
  if (!source.DEMO_WIDGET_KEY) warnings.push("DEMO_WIDGET_KEY is not set: the landing page shows no live demo.");
  return { errors, warnings };
}

/** Boot check for the web server and the worker: logs warnings, exits 1 on launch-blocking problems. */
export function exitOnBadProductionEnv(role: "web" | "worker") {
  const { errors, warnings } = productionEnvProblems();
  for (const w of warnings) console.warn(`[ostel:${role}] ${w}`);
  if (errors.length) {
    console.error(`[ostel:${role}] Can't start:\n- ${errors.join("\n- ")}`);
    process.exit(1);
  }
}

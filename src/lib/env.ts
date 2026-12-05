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

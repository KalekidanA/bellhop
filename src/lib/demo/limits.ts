/** Landing-page "Try it on your website" demo: hard limits. */
export const DEMO = { maxPages: 5, questions: 5, maxOutputTokens: 500, maxQuestionChars: 500 } as const;

/** UsageLedger pool id for demo AI spend (not a workspace). */
export const DEMO_POOL = "demo";

export const DEMO_BUSY = "Demo is busy, sign up free to try it on your site.";

/** DEMO_DAILY_BUDGET_USD → micro-dollars (default $1.00; unset, blank or invalid uses the default). */
export function demoBudgetMicros(raw: string | undefined = process.env.DEMO_DAILY_BUDGET_USD) {
  const n = raw?.trim() ? Number(raw) : 1;
  return Math.round((Number.isFinite(n) && n >= 0 ? n : 1) * 1e6);
}

export const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/** USD from the provider → micro-dollars, rounded up. */
export const usdToMicros = (usd: number) => Math.ceil(Math.round(usd * 1e9) / 1000);

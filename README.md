# Ostel by Thalor Labs

Your website's front desk: AI answers grounded in your own docs, plus a live shared inbox. $19/mo flat, unlimited seats, bring your own AI key.

Next.js 16 (App Router) · PostgreSQL + pgvector · Prisma 7 · SSE over Postgres LISTEN/NOTIFY · Stripe · Resend. One Node server, no Redis, no separate worker.

## Local setup

Needs Node 22 and PostgreSQL 15+ with the `pgvector` extension.

```bash
# Debian/Ubuntu: apt-get install postgresql-16 postgresql-16-pgvector
service postgresql start
createdb ostel                         # user/pass postgres/postgres in .env.example
cp .env.example .env                     # then fill ENCRYPTION_KEY and SESSION_SECRET:
openssl rand -base64 32                  #   → ENCRYPTION_KEY
openssl rand -base64 48                  #   → SESSION_SECRET
npm install
npx prisma migrate deploy
npm run db:seed                          # demo@ostel.dev / ostel-demo
npm run dev                              # http://localhost:3000
```

Checks: `npm run typecheck && npm run lint && npm test && npm run build`. `npm run widget` builds `public/widget.js` and fails above 25 KB gzipped (CI runs it).

### Testing without real providers

- **Fake AI:** `node scripts/fake-ai.mjs 4010`, then `OSTEL_FAKE_AI_URL=http://127.0.0.1:4010/v1 ALLOW_PRIVATE_CRAWL=1 npm run dev`. Connect any `sk-…` key on the AI Key page.
- **Fake Stripe:** put `STRIPE_SECRET_KEY=sk_test_fake_local`, `STRIPE_WEBHOOK_SECRET=whsec_local_e2e`, `STRIPE_PRICE_PRO=price_fake_pro` in `.env` and add `OSTEL_FAKE_STRIPE_URL=http://127.0.0.1:4040` to the dev command.
- **E2E scripts** (Playwright, against the running dev server with both fakes): `npx tsx scripts/phase4-smoke.ts`, then `phase5-e2e.ts` … `phase8-e2e.ts`.
- **Agency (Phase 10):** set `PLATFORM_OPENROUTER_KEY` (any string), `INBOUND_EMAIL_DOMAIN=in.ostel.test`, `RESEND_WEBHOOK_SECRET=whsec_<base64>` and `RESEND_API_KEY=re_test_local` in `.env`, run dev with `OSTEL_FAKE_AI_URL=… OSTEL_FAKE_RESEND_URL=http://127.0.0.1:4050`, then `npx tsx scripts/phase10-e2e.ts`.
- **Business + founding (Phase 11):** run dev with the fake Stripe and the 7 `STRIPE_PRICE_*` vars shown at the top of `scripts/phase11-e2e.ts`, then run that script with the same vars (founding checkout, expiry, webhook confirm, plan switch, cancel, sold-out view).
- **Onboarding (Phase 13):** `npx tsx scripts/phase13-e2e.ts` against the dev server (plan helper without JS, `?plan=` → welcome profile → checklist, AI key flow, Billing AI credits; with `OSTEL_FAKE_AI_URL` also the automatic test answer). Signup is rate-limited to 5 per IP, so restart dev between runs.
- **Beginner wins (Phase 15):** with `PLATFORM_OPENROUTER_KEY` set (any string) and the fake AI, run `npx tsx scripts/phase15-e2e.ts` (serves a test site on :4050; landing demo → signup keeps the site → starter + quick questions → unanswered questions + Add the answer → weekly summary + opt-out). Restart dev first (signup rate limit).
- **Expert tools (Phase 16):** with the fake AI, run `npx tsx scripts/phase16-e2e.ts` (webhook receiver on :4060; REST API auth/scopes/rate limit, reply/resolve/reopen, knowledge, usage, signed event webhooks + a scheduled retry, chosen model reaching the provider, saved replies via "/", inbox shortcuts, Developers page, `/docs/api`).
- **Phone inbox + languages (Phase 17):** export the `VAPID_*` vars (`eval "$(node scripts/vapid-keys.mjs | sed 's/^/export /')"`), run dev with the fake AI and `ALLOW_PRIVATE_CRAWL=1`, then `npx tsx scripts/phase17-e2e.ts` (manifest/service worker/offline page, Spanish visitor → Spanish prompt + note, push fan-out on escalation, inbox Auto-translate + translated reply). Real push needs HTTPS (or localhost) and a real browser.
- **Tests:** `npm test` also runs the hard-cap tests against `DATABASE_URL` (`src/lib/agency/usage.db.test.ts`); they skip if it isn't set.

## Environment variables

| Variable | Required | What it does |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres URL. Must allow session-level `LISTEN` (direct connection or a **session-mode** pooler, not a transaction pooler). |
| `APP_URL` | yes | Public base URL, no trailing slash, e.g. `https://ostel.thalorlabs.app`. Used for links, OAuth callback, Stripe return URLs and CSRF checks. |
| `ENCRYPTION_KEY` | yes | 32 random bytes, base64. Encrypts stored AI keys and webhook secrets (AES-256-GCM). |
| `ENCRYPTION_KEY_VERSION` | no | Current key version (default 1). To rotate: bump it, put the new key in `ENCRYPTION_KEY`, keep the old one as `ENCRYPTION_KEY_V<old>` until every credential is re-saved. |
| `SESSION_SECRET` | yes | Long random string; HMACs session, magic-link and invite tokens. Changing it signs everyone out. |
| `STRIPE_SECRET_KEY` | for billing | Stripe secret key (`sk_live_…`). Without it the Billing page says billing isn't set up. |
| `STRIPE_WEBHOOK_SECRET` | for billing | Signing secret of the webhook endpoint (`whsec_…`). |
| `STRIPE_PRICE_PRO` | for billing | Price id of the $29/mo Pro price (`price_…`). |
| `STRIPE_PRICE_BUSINESS` | Business | Price id of the $89/mo Business price. Business checkout appears when set. |
| `STRIPE_PRICE_PRO_FOUNDING`, `STRIPE_PRICE_BUSINESS_FOUNDING`, `STRIPE_PRICE_AGENCY_FOUNDING` | founding | $21 / $72 / $199 monthly prices for the first `FOUNDING_LIMIT` paying workspaces. A plan without its founding price is sold at the regular price only. |
| `FOUNDING_LIMIT` | no | Founding-member places (default 100). |
| `RESEND_API_KEY` | prod | Resend API key. Without it, dev prints emails to the log; production throws. |
| `EMAIL_FROM` | yes | Sender, e.g. `Ostel <hello@ostel.thalorlabs.app>` (domain must be verified in Resend). |
| `DEMO_WIDGET_KEY` | no | Public key of the widget shown live on the landing page. Unset in production = no demo. |
| `DEMO_DAILY_BUDGET_USD` | no | Landing "Try it on your website" demo: global AI spend cap per UTC day, in USD (default `1.00`). The demo uses `PLATFORM_OPENROUTER_KEY` and is hidden without it. Limits: 1 demo per IP per day, 5 questions, 500 output tokens per answer. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | for phone push | Web Push for the installable phone inbox. Generate the pair once with `node scripts/vapid-keys.mjs`; subject is `mailto:you@yourdomain` or an https URL. Keep the same keys forever (changing them drops every device's subscription). Unset = the Settings toggle says push isn't set up. |
| `OSTEL_WORKER` | no | Background jobs run inside the web server; set `off` on extra replicas. |
| `TRUSTED_IP_HEADER` | no | Header holding the real client IP, for rate limits. Default: `x-real-ip`, else the last `x-forwarded-for` hop (right for Railway, Render and Vercel). Behind Cloudflare's proxy set `cf-connecting-ip`. |
| `ALLOW_PRIVATE_CRAWL` | dev only | `1` lets the crawler and webhooks reach localhost/private IPs. Never set in production. |
| `STRIPE_PRICE_AGENCY` | Agency | Price id of the $249/mo Agency price. Agency checkout appears when set. |
| `STRIPE_PRICE_AGENCY_EXTRA_CLIENT` | Agency | $9/mo recurring price used as a quantity add-on (one per extra client). |
| `STRIPE_PRICE_AI_TOPUP` | Business, Agency | $25 one-time price, Stripe product **"Ostel AI credits (+3,000)"**: +3,000 AI credits for the current period (on top of the plan's 2,000 Business / 5,000 Agency credits). 1 credit = $0.004 of real AI cost, so a top-up costs us at most $12 and the plans at most $8 / $20. |
| `STRIPE_PRICE_SMS_TOPUP` | Agency | $10 one-time price: +300 texts for the current period. |
| `PLATFORM_OPENROUTER_KEY` | Agency | Ostel's own OpenRouter key for included AI (`openai/gpt-4o-mini`). Without it, Agency clients use their own keys. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | Agency | SMS escalation alerts and phone verification. `TWILIO_FROM` is your E.164 number. |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID` | Agency | Cloudflare for SaaS custom hostnames (token needs SSL and Certificates: Edit on the zone). |
| `CUSTOM_HOSTNAME_TARGET` | Agency | CNAME target agencies point their domains at (your fallback origin host). Default: `APP_URL`'s host. |
| `SUPPORT_EMAIL` | Agency | Receives "Book setup" requests. |
| `INBOUND_EMAIL_DOMAIN` | Agency | Domain receiving the email channel, e.g. `in.ostel.thalorlabs.app`. |
| `RESEND_WEBHOOK_SECRET` | Agency | Signing secret (`whsec_…`) of the Resend webhook for `email.received`. |
| `OSTEL_FAKE_AI_URL`, `OSTEL_FAKE_STRIPE_URL`, `OSTEL_FAKE_RESEND_URL`, `OSTEL_FAKE_TWILIO_URL`, `OSTEL_FAKE_CLOUDFLARE_URL` | dev only | Point provider calls at local fakes. Ignored when `NODE_ENV=production`. |

## External services

### Postgres + pgvector (Neon or any Postgres)
- **Neon:** create a project (Postgres 16), then run `CREATE EXTENSION IF NOT EXISTS vector;` once (the migration also does it). Use the **direct** connection string (no `-pooler` in the host) for `DATABASE_URL`: realtime needs `LISTEN/NOTIFY` on a session connection.
- **Railway / self-hosted:** any Postgres with pgvector (Railway's "pgvector" template works).
- Migrations run automatically when the Docker container starts (`prisma migrate deploy`).

### Stripe
1. Products with recurring monthly prices: **Pro $29** → `STRIPE_PRICE_PRO`, **Business $89** → `STRIPE_PRICE_BUSINESS`, **Agency $249** → `STRIPE_PRICE_AGENCY`, and the founding prices **Pro $21**, **Business $72**, **Agency $199** → `STRIPE_PRICE_PRO_FOUNDING`, `STRIPE_PRICE_BUSINESS_FOUNDING`, `STRIPE_PRICE_AGENCY_FOUNDING`. Set `FOUNDING_LIMIT` (default 100).
2. Settings → Billing → **Customer Portal**: enable it, allow cancel and payment-method updates. **Turn off plan switching** in the portal: plan changes happen on Ostel's Billing page, which keeps founding members on founding prices.
3. Developers → Webhooks → endpoint `APP_URL/api/stripe/webhook` with events `checkout.session.completed`, `checkout.session.expired`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted` → signing secret into `STRIPE_WEBHOOK_SECRET`.
4. Run one test-mode checkout end to end before switching to live keys.

### OpenRouter (1-click AI)
Nothing to register in advance: the OAuth PKCE flow sends `callback_url = APP_URL/api/ai/openrouter/callback`. `APP_URL` must be the public https URL users visit.

### Resend (email)
Add and verify the sending domain (e.g. `ostel.thalorlabs.app`) with the SPF/DKIM DNS records Resend gives you, create an API key → `RESEND_API_KEY`, and set `EMAIL_FROM` to an address on that domain.

### Business + Agency extras (Stripe, OpenRouter, Twilio, Resend, Cloudflare)

1. **Stripe:** create prices: Extra client $9/mo (recurring, per unit), AI top-up $25 one-time (product "Ostel AI credits (+3,000)"), SMS top-up $10 one-time → `STRIPE_PRICE_AGENCY_EXTRA_CLIENT`, `STRIPE_PRICE_AI_TOPUP`, `STRIPE_PRICE_SMS_TOPUP` (Agency/Business prices: see Stripe above; Business uses the same top-ups). In the Customer Portal allow changing the extra-client quantity. The existing webhook events are enough (top-ups arrive as `checkout.session.completed`).
2. **OpenRouter:** create a dedicated key → `PLATFORM_OPENROUTER_KEY`, and set a monthly credit limit on it in OpenRouter as a global backstop (the app already hard-caps each agency).
3. **Twilio:** buy a number → `TWILIO_FROM`; for US numbers complete A2P 10DLC brand + campaign registration (use case: account notifications) before texts deliver.
4. **Resend:** the domains API needs a plan that allows enough domains (one per client with a sending domain). For the email channel, enable receiving on `INBOUND_EMAIL_DOMAIN` (add the MX record Resend shows), add a webhook `APP_URL/api/email/inbound` for `email.received` → `RESEND_WEBHOOK_SECRET`.
5. **Cloudflare for SaaS:** on the zone serving Ostel, enable Custom Hostnames, set a fallback origin (e.g. `customers.ostel.thalorlabs.app` → your app) → `CUSTOM_HOSTNAME_TARGET`; create an API token with SSL and Certificates: Edit → `CLOUDFLARE_API_TOKEN`, plus `CLOUDFLARE_ZONE_ID`. First 100 hostnames are free, then $0.10/mo each.
6. **Landing demo (Phase 15):** the "Try it on your website" demo spends `PLATFORM_OPENROUTER_KEY` credit, capped by `DEMO_DAILY_BUDGET_USD` (default $1/day, metered in `UsageLedger` as `DEMO_AI` under pool `demo`). Keep the OpenRouter key's own monthly limit as a backstop.
7. Set `SUPPORT_EMAIL`. Re-check every assumed API shape listed in `DECISIONS.md` (Phase 10) against current docs.

## Deploy

### Docker (Railway, Render, Fly, a VPS)
```bash
docker build -t ostel .
docker run -p 3000:3000 --env-file .env ostel
```
The image runs `prisma migrate deploy` and then the standalone Next server on port 3000. On **Railway**: New project → Deploy from GitHub (it picks up the Dockerfile) → add a pgvector Postgres → set the env vars above → add the custom domain. Run **one** web instance (rate limits and AI generation are per process); if you add replicas, set `OSTEL_WORKER=off` on all but one.

### Vercel Pro
Works, with caveats: SSE streams are capped by the function duration limit (clients reconnect and resume automatically), and the in-process job worker only runs while an instance is alive, so knowledge indexing and alert emails are slower. A single always-on Node server is the recommended target.

### Cloudflare DNS for `ostel.thalorlabs.app`
1. In the `thalorlabs.app` zone add `CNAME ostel → <your host's target>` (Railway/Render/Vercel show it when you add the custom domain).
2. Either keep it **DNS only** (grey cloud) until the host has issued its certificate, or proxy it (orange cloud) with SSL mode **Full (strict)**. If proxied, set `TRUSTED_IP_HEADER=cf-connecting-ip` and make sure SSE isn't buffered (Cloudflare streams `text/event-stream` by default).
3. Set `APP_URL=https://ostel.thalorlabs.app`.

## Installing the widget
```html
<script src="https://ostel.thalorlabs.app/widget.js" data-key="pk_…" async></script>
```
The Widget page shows the snippet with your key. An empty "Allowed sites" list lets any site use the key; listing sites locks it to them.

The widget's buttons and messages follow the visitor's browser language (English, Spanish, French, German, Portuguese, Italian, Dutch, Russian, Chinese, Japanese, Arabic). Force one with `data-lang="es"`. The AI answers in the language the visitor writes in.

## Phone inbox (PWA)
On a phone, open the dashboard and use Settings → Phone inbox → "Add to home screen" (Android/Chrome shows an install button; on iPhone use Safari's Share → Add to Home Screen, iOS 16.4+). Then turn on notifications for that device. Pushes go out when a chat needs a human, and when a visitor writes in a chat the team is handling (only to the assignee if it's assigned). On an Agency/Business custom domain the installed app carries the brand's name and logo.

## Public API and event webhooks

Owners/admins create API keys and event webhooks on **Developers** (`/developers`); the full guide with curl examples and Zapier/Make steps is served at **`/docs/api`**.

- **REST API v1** under `/api/v1` with `Authorization: Bearer ostk_…`: list/get conversations and messages, send an agent reply, resolve/reopen, list/add knowledge sources (URL or text), get usage. Keys are read-only or read & write, shown once (only a SHA-256 hash is stored), revocable, 60 requests/minute per key (429 + `Retry-After`), and failed-auth attempts are slowed per IP. Code: `src/lib/api/` (`keys.ts` auth, `http.ts` wrapper, `v1.ts` handlers, `serialize.ts` shapes) and `src/app/api/v1/`.
- **Event webhooks:** `conversation.created`, `conversation.needs_human`, `message.created`, `conversation.resolved` (and `ping` for tests), signed exactly like the alert webhooks below (`Ostel-Signature`, `Ostel-Event`, `Ostel-Delivery`). Body: `{ id, type, created, data: { conversation, message? } }` with the same objects the API returns. Non-2xx/timeouts are retried after 1 min, 5 min, 30 min, 2 h, 6 h (6 attempts); every attempt is in the delivery log (last 30, "Retry now"). Deliveries run as `deliver_event` jobs in the worker.
- No new env vars. Rate limits are per process like the others (fine for one server).

## Verifying Ostel webhooks

Webhook alert channels (and event webhooks, see above) POST JSON with these headers:

- `Ostel-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`
- `Ostel-Event`: `conversation.needs_human`, `conversation.low_confidence`, `conversation.offline_message` (or `ping` for tests)
- `Ostel-Delivery`: event id, stable across retries. Use it to de-duplicate.

Body: `{ id, type, created, data: { workspace: {id, name}, conversation: {id, status, reason, url, visitor: {name, email}, pageUrl, lastMessage} } }`.

Verify against the **raw** body, reject timestamps older than 5 minutes, compare in constant time:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyOstel(secret, rawBody, header, toleranceSec = 300) {
  const parts = Object.groupBy((header ?? "").split(",").map((p) => p.trim().split("=")), ([k]) => k);
  const t = Number(parts.t?.[0]?.[1]);
  if (!t || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex"));
  return (parts.v1 ?? []).some(([, sig]) => sig?.length === expected.length && timingSafeEqual(Buffer.from(sig), expected));
}
```

(This mirrors `verifyWebhook` in `src/lib/webhook-signing.ts`.) The secret (`whsec_…`) is shown once when you add the channel; "New secret" rotates it.

## Security notes

- AI keys: AES-256-GCM with per-record IV and workspace-bound AAD, decrypted only inside server-side AI calls, never sent to the browser (only the last 4 characters). Errors and logs pass through `redactSecrets`.
- Sessions: random 32-byte tokens, only an HMAC stored; cookie `HttpOnly`, `SameSite=Lax`, `Secure` in production.
- CSRF: Next's Server Action origin check plus our own check in `src/proxy.ts` (`src/lib/csrf.ts`) on every non-GET request except the public widget API, the bearer-key REST API (`/api/v1`, no cookies) and the Stripe/Resend webhooks.
- Rate limits: in-memory token buckets for login, signup, magic links, invite/magic-link tokens, workspace creation, every public widget route and the REST API (per key, plus per IP for bad keys).
- API keys (`ostk_…`): 192 random bits, only a SHA-256 hash stored, shown once, redacted from logs by `redactSecrets`.
- Headers: `X-Frame-Options: DENY`/`frame-ancestors 'none'`, `nosniff`, strict referrer policy, HSTS in production.
- SSRF: crawler, webhooks and Slack URLs are checked against private/loopback/link-local IPs on every hop.

See `DECISIONS.md` for the reasoning behind these choices and `PROGRESS.md` for the build log.

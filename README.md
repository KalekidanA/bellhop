# Bellhop by Thalor Labs

Your website's front desk: AI answers grounded in your own docs, plus a live shared inbox. $19/mo flat, unlimited seats, bring your own AI key.

Next.js 16 (App Router) · PostgreSQL + pgvector · Prisma 7 · SSE over Postgres LISTEN/NOTIFY · Stripe · Resend. One Node server, no Redis, no separate worker.

## Local setup

Needs Node 22 and PostgreSQL 15+ with the `pgvector` extension.

```bash
# Debian/Ubuntu: apt-get install postgresql-16 postgresql-16-pgvector
service postgresql start
createdb bellhop                         # user/pass postgres/postgres in .env.example
cp .env.example .env                     # then fill ENCRYPTION_KEY and SESSION_SECRET:
openssl rand -base64 32                  #   → ENCRYPTION_KEY
openssl rand -base64 48                  #   → SESSION_SECRET
npm install
npx prisma migrate deploy
npm run db:seed                          # demo@bellhop.dev / bellhop-demo
npm run dev                              # http://localhost:3000
```

Checks: `npm run typecheck && npm run lint && npm test && npm run build`. `npm run widget` builds `public/widget.js` and fails above 25 KB gzipped (CI runs it).

### Testing without real providers

- **Fake AI:** `node scripts/fake-ai.mjs 4010`, then `BELLHOP_FAKE_AI_URL=http://127.0.0.1:4010/v1 ALLOW_PRIVATE_CRAWL=1 npm run dev`. Connect any `sk-…` key on the AI Key page.
- **Fake Stripe:** put `STRIPE_SECRET_KEY=sk_test_fake_local`, `STRIPE_WEBHOOK_SECRET=whsec_local_e2e`, `STRIPE_PRICE_PRO=price_fake_pro` in `.env` and add `BELLHOP_FAKE_STRIPE_URL=http://127.0.0.1:4040` to the dev command.
- **E2E scripts** (Playwright, against the running dev server with both fakes): `npx tsx scripts/phase4-smoke.ts`, then `phase5-e2e.ts` … `phase8-e2e.ts`.

## Environment variables

| Variable | Required | What it does |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres URL. Must allow session-level `LISTEN` (direct connection or a **session-mode** pooler, not a transaction pooler). |
| `APP_URL` | yes | Public base URL, no trailing slash, e.g. `https://bellhop.thalorlabs.app`. Used for links, OAuth callback, Stripe return URLs and CSRF checks. |
| `ENCRYPTION_KEY` | yes | 32 random bytes, base64. Encrypts stored AI keys and webhook secrets (AES-256-GCM). |
| `ENCRYPTION_KEY_VERSION` | no | Current key version (default 1). To rotate: bump it, put the new key in `ENCRYPTION_KEY`, keep the old one as `ENCRYPTION_KEY_V<old>` until every credential is re-saved. |
| `SESSION_SECRET` | yes | Long random string; HMACs session, magic-link and invite tokens. Changing it signs everyone out. |
| `STRIPE_SECRET_KEY` | for billing | Stripe secret key (`sk_live_…`). Without it the Billing page says billing isn't set up. |
| `STRIPE_WEBHOOK_SECRET` | for billing | Signing secret of the webhook endpoint (`whsec_…`). |
| `STRIPE_PRICE_PRO` | for billing | Price id of the $19/mo Pro price (`price_…`). |
| `RESEND_API_KEY` | prod | Resend API key. Without it, dev prints emails to the log; production throws. |
| `EMAIL_FROM` | yes | Sender, e.g. `Bellhop <hello@bellhop.thalorlabs.app>` (domain must be verified in Resend). |
| `DEMO_WIDGET_KEY` | no | Public key of the widget shown live on the landing page. Unset in production = no demo. |
| `BELLHOP_WORKER` | no | Background jobs run inside the web server; set `off` on extra replicas. |
| `TRUSTED_IP_HEADER` | no | Header holding the real client IP, for rate limits. Default: `x-real-ip`, else the last `x-forwarded-for` hop (right for Railway, Render and Vercel). Behind Cloudflare's proxy set `cf-connecting-ip`. |
| `ALLOW_PRIVATE_CRAWL` | dev only | `1` lets the crawler and webhooks reach localhost/private IPs. Never set in production. |
| `BELLHOP_FAKE_AI_URL`, `BELLHOP_FAKE_STRIPE_URL` | dev only | Point AI / Stripe calls at local fakes. Ignored when `NODE_ENV=production`. |

## External services

### Postgres + pgvector (Neon or any Postgres)
- **Neon:** create a project (Postgres 16), then run `CREATE EXTENSION IF NOT EXISTS vector;` once (the migration also does it). Use the **direct** connection string (no `-pooler` in the host) for `DATABASE_URL`: realtime needs `LISTEN/NOTIFY` on a session connection.
- **Railway / self-hosted:** any Postgres with pgvector (Railway's "pgvector" template works).
- Migrations run automatically when the Docker container starts (`prisma migrate deploy`).

### Stripe
1. Product "Bellhop Pro" with a recurring **$19/month** price → `STRIPE_PRICE_PRO`.
2. Settings → Billing → **Customer Portal**: enable it, allow cancel and payment-method updates.
3. Developers → Webhooks → endpoint `APP_URL/api/stripe/webhook` with events `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted` → signing secret into `STRIPE_WEBHOOK_SECRET`.
4. Run one test-mode checkout end to end before switching to live keys.

### OpenRouter (1-click AI)
Nothing to register in advance: the OAuth PKCE flow sends `callback_url = APP_URL/api/ai/openrouter/callback`. `APP_URL` must be the public https URL users visit.

### Resend (email)
Add and verify the sending domain (e.g. `bellhop.thalorlabs.app`) with the SPF/DKIM DNS records Resend gives you, create an API key → `RESEND_API_KEY`, and set `EMAIL_FROM` to an address on that domain.

## Deploy

### Docker (Railway, Render, Fly, a VPS)
```bash
docker build -t bellhop .
docker run -p 3000:3000 --env-file .env bellhop
```
The image runs `prisma migrate deploy` and then the standalone Next server on port 3000, as the unprivileged `node` user. In production the server refuses to start (exit 1, reasons in the log) if `APP_URL` isn't a public https URL, `ENCRYPTION_KEY` isn't 32 bytes, `SESSION_SECRET` is under 32 characters, or a local-test variable (`ALLOW_PRIVATE_CRAWL`, `BELLHOP_FAKE_*`) is set; missing Resend/Stripe/`DEMO_WIDGET_KEY` only log a warning. Optional build arg `APP_URL` (default `https://bellhop.thalorlabs.app`) is used only for the few prerendered pages. On **Railway**: New project → Deploy from GitHub (it picks up the Dockerfile) → add a pgvector Postgres → set the env vars above → add the custom domain. Run **one** web instance (rate limits and AI generation are per process); if you add replicas, set `BELLHOP_WORKER=off` on all but one.

### Vercel Pro
Works, with caveats: SSE streams are capped by the function duration limit (clients reconnect and resume automatically), and the in-process job worker only runs while an instance is alive, so knowledge indexing and alert emails are slower. A single always-on Node server is the recommended target.

### Cloudflare DNS for `bellhop.thalorlabs.app`
1. In the `thalorlabs.app` zone add `CNAME bellhop → <your host's target>` (Railway/Render/Vercel show it when you add the custom domain).
2. Either keep it **DNS only** (grey cloud) until the host has issued its certificate, or proxy it (orange cloud) with SSL mode **Full (strict)**. If proxied, set `TRUSTED_IP_HEADER=cf-connecting-ip` and make sure SSE isn't buffered (Cloudflare streams `text/event-stream` by default).
3. Set `APP_URL=https://bellhop.thalorlabs.app`.

## Installing the widget
```html
<script src="https://bellhop.thalorlabs.app/widget.js" data-key="pk_…" async></script>
```
The Widget page shows the snippet with your key. An empty "Allowed sites" list lets any site use the key; listing sites locks it to them.

## Verifying Bellhop webhooks

Webhook alert channels POST JSON with these headers:

- `Bellhop-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`
- `Bellhop-Event`: `conversation.needs_human`, `conversation.low_confidence`, `conversation.offline_message` (or `ping` for tests)
- `Bellhop-Delivery`: event id, stable across retries. Use it to de-duplicate.

Body: `{ id, type, created, data: { workspace: {id, name}, conversation: {id, status, reason, url, visitor: {name, email}, pageUrl, lastMessage} } }`.

Verify against the **raw** body, reject timestamps older than 5 minutes, compare in constant time:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyBellhop(secret, rawBody, header, toleranceSec = 300) {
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
- CSRF: Next's Server Action origin check plus our own check in `src/proxy.ts` (`src/lib/csrf.ts`) on every non-GET request except the public widget API and the Stripe webhook.
- Rate limits: in-memory token buckets for login, signup, magic links, invite/magic-link tokens, workspace creation and every public widget route.
- Headers: `X-Frame-Options: DENY`/`frame-ancestors 'none'`, `nosniff`, strict referrer policy, HSTS in production.
- SSRF: crawler, webhooks and Slack URLs are checked against private/loopback/link-local IPs (incl. IPv4-mapped/NAT64 IPv6) on every hop, and each connection is pinned to the address that passed the check (no DNS rebinding).

See `DECISIONS.md` for the reasoning behind these choices and `PROGRESS.md` for the build log.

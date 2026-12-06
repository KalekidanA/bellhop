# Ostel launch checklist

One ordered list of everything to do by hand before Ostel goes public. It replaces the scattered "Manual launch steps" in PROGRESS.md (kept there as history). Details for each step are in README.md.

**Start these first: they take days.**
- [ ] **Twilio A2P 10DLC** (US text alerts on Business/Agency): buy a number, register the brand + campaign. Sample message: "Ostel code: 123456". Approval can take 1–3 weeks. Until it's approved, leave the Twilio variables empty and text alerts stay off (email alerts still work).
- [ ] **Lawyer review** of `/terms` and `/privacy`. They're plain-language drafts written to match how Ostel actually works, not legal advice. Do this before taking payments at scale.
- [ ] **Thalor Labs LLC** (if you're forming it): once it exists, update the Stripe business name and the "Thalor Labs" wording in the Terms.

## 1. Code
- [ ] Merge the pull request into `main`. CI must be green: tests, production build, and the migration drift check. The web service runs new migrations on start, up to `20261206700000_two_step_lockout`.

## 2. Database (Neon recommended)
- [ ] Create a Postgres 16 project. Pooled string (host has `-pooler`) → `DATABASE_URL`; direct string → `DIRECT_DATABASE_URL`.
- [ ] Turn on Neon's backups / point-in-time restore.

## 3. Secrets (generate once, store in your password manager)
- [ ] `ENCRYPTION_KEY` = `openssl rand -base64 32`. **If you lose it, every customer has to reconnect their AI key.**
- [ ] `SESSION_SECRET` = `openssl rand -base64 48`
- [ ] VAPID keys for phone notifications: `node scripts/vapid-keys.mjs` → `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT=mailto:hello@ostel.thalorlabs.app`. Never change them after launch.

## 4. Railway (two services from the same repo, branch `main`)
- [ ] **web**: Dockerfile, healthcheck path `/api/health`, all variables from README, `APP_URL=https://ostel.thalorlabs.app`, `SUPPORT_EMAIL=support@thalorlabs.app`, `TRUSTED_IP_HEADER=cf-connecting-ip`. It runs migrations on start.
- [ ] **worker**: same repo and variables, plus `OSTEL_ROLE=worker`. No domain, no healthcheck.
- [ ] Check `https://<railway-url>/api/health` returns 200 (database ok and worker heartbeat fresh).

## 5. Cloudflare (thalorlabs.app)
- [ ] DNS: `CNAME ostel → <Railway target>`, proxied. SSL **Full (strict)**. Rocket Loader off.
- [ ] Cache rule: bypass cache for `/api/*`, `/sw.js`, `/manifest.webmanifest`.
- [ ] **Agency/Business custom domains:** enable Custom Hostnames (Cloudflare for SaaS), set the fallback origin → `CUSTOM_HOSTNAME_TARGET`, create an API token (SSL and Certificates: Edit) → `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID`.

## 6. Email (Resend)
- [ ] Verify the domain `ostel.thalorlabs.app` (add the SPF/DKIM records in Cloudflare). `RESEND_API_KEY`, `EMAIL_FROM="Ostel <hello@ostel.thalorlabs.app>"`.
- [ ] Business/Agency support inbox: enable receiving on `in.ostel.thalorlabs.app` (MX record) → `INBOUND_EMAIL_DOMAIN`. Add the webhook `https://ostel.thalorlabs.app/api/email/inbound` (event `email.received`) → `RESEND_WEBHOOK_SECRET`.
- [ ] Use a Resend plan that allows one extra domain per Business/Agency client sending domain.

## 7. Stripe (do everything in **test mode** first, then repeat in live mode)
- [ ] Business name "Thalor Labs", statement descriptor `OSTEL`, support email support@thalorlabs.app.
- [ ] Products and prices (monthly unless noted):

| Product | Price | Variable |
|---|---|---|
| Ostel Pro | $29 | `STRIPE_PRICE_PRO` |
| Ostel Pro (founding) | $21 | `STRIPE_PRICE_PRO_FOUNDING` |
| Ostel Business | $89 | `STRIPE_PRICE_BUSINESS` |
| Ostel Business (founding) | $72 | `STRIPE_PRICE_BUSINESS_FOUNDING` |
| Ostel Agency | $249 | `STRIPE_PRICE_AGENCY` |
| Ostel Agency (founding) | $199 | `STRIPE_PRICE_AGENCY_FOUNDING` |
| Ostel extra client | $9 per unit | `STRIPE_PRICE_AGENCY_EXTRA_CLIENT` |
| Ostel AI credits (+3,000) | $25 one-time | `STRIPE_PRICE_AI_TOPUP` |
| Ostel SMS top-up (+300) | $10 one-time | `STRIPE_PRICE_SMS_TOPUP` |

- [ ] `FOUNDING_LIMIT=100`.
- [ ] Customer Portal: allow cancel, card update, and extra-client quantity changes. **Turn off plan switching** (switching happens on Ostel's Billing page).
- [ ] Webhook `https://ostel.thalorlabs.app/api/stripe/webhook` with `checkout.session.completed`, `checkout.session.expired`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted` → `STRIPE_WEBHOOK_SECRET`. Secret key → `STRIPE_SECRET_KEY`.

## 8. AI (OpenRouter)
- [ ] Create a dedicated key for Ostel AI → `PLATFORM_OPENROUTER_KEY`. **Set a monthly credit limit on it in OpenRouter** as a backstop (for example $50 at the start). Ostel's own caps should never get near it.
- [ ] Optional: `DEMO_DAILY_BUDGET_USD` (default $1/day) for the landing page's "Try it on your website" demo.

## 9. Monitoring and backups
- [ ] Uptime monitor (Better Stack or UptimeRobot, free): `https://ostel.thalorlabs.app/api/health`, alerts to email + their phone app.
- [ ] Optional Sentry: DSN → `SENTRY_DSN` on both services.
- [ ] Independent daily backup: Cloudflare R2 bucket + token, run `scripts/backup.sh` daily (Railway cron or a GitHub Action). Do one restore test now.

## 10. Your own setup (on the live site)
- [ ] Sign up with your own email and turn on two-step login (Settings → Two-step login). Save the backup codes.
- [ ] In your workspace, connect AI, add the Ostel landing page and docs as knowledge, then set `DEMO_WIDGET_KEY` to that widget's key, so the landing page shows a real working chat.
- [ ] Install the phone inbox: Settings → Phone inbox → Add to home screen → turn on notifications.

## 11. Smoke test in production (Stripe still in test mode)
- [ ] Sign up a second test account and connect AI with 1 click. Add a website, paste the snippet on a test page, ask a question, and get a cited answer.
- [ ] Ask for a human. The alert email and phone push arrive, and you reply live from the inbox.
- [ ] Upgrade to Pro with test card `4242 4242 4242 4242`, then check the founding price, "X of 100 spots left" and badge removal.
- [ ] Switch to Business: "AI is included" shows. Buy an AI top-up and see the credits go up.
- [ ] Cancel in the portal: the plan ends, and Settings → Delete workspace then works.

## 12. Go live
- [ ] Re-check against the live sites: the Intercom prices on the landing page, the site-builder install steps (WordPress/Wix/Squarespace/Shopify/Webflow), the "Where do I find my key?" links, and the AI model list on the AI Key page.
- [ ] Recreate the step 7 products, portal and webhook in Stripe **live mode**, and swap in the live keys and price ids. Restart both services.
- [ ] Make one real $21 Pro purchase with your own card, then refund it.
- [ ] Announce.

## After launch
- Watch Railway memory and `/api/health` for the first weeks (PERFORMANCE.md → Not tested).
- Phase 20 (your private owner dashboard: money, costs, statements) is next on the roadmap. Customers never see it.

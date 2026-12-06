# Ostel by Thalor Labs — Project Spec

You are a senior full-stack engineer building **Ostel**, a lean, production-ready alternative to Intercom/Drift. Work autonomously through the phases below. Don't ask questions unless a decision is irreversible; otherwise pick the simplest sound option, log it in `DECISIONS.md`, and keep going.

## Working rules
1. This file is the spec. `PROGRESS.md` is the checklist — update it after each phase.
2. Build in phase order. After each phase: `npm run typecheck && npm run lint && npm test`, fix failures, `git commit -m "phase N: …"`, update PROGRESS.md (incl. "Notes for next session"), push the branch. The user is on a phone: keep messages short.
2a. **Autopilot (no user hand-off):** never ask the user to open a new session. Run each unchecked phase in PROGRESS.md (skip any marked ON HOLD) in its own fresh-context subagent: give it only "Read CLAUDE.md + PROGRESS.md, do Phase N per rule 2, return a ≤5-line summary". Then start the next unchecked phase the same way until none remain. Stop only for an irreversible decision or after 2 failed attempts at the same phase, and write the blocker at the top of PROGRESS.md. From a terminal, `scripts/autopilot.sh` does the same with one new `claude -p` session per phase.
3. Sonnet for routine UI/CRUD. Opus for Phase 2 (keys/encryption/OAuth), the realtime inbox, Stripe webhooks.
4. Don't re-read files you just wrote. Don't paste large files into chat. Don't add deps when ~30 lines will do. No boilerplate comments.
5. Before using any external API (OpenRouter OAuth, Stripe, Resend), check its current official docs once. Don't guess endpoints.
6. Vitest tests only for risky logic: encryption, PKCE, plan gating, chunking/retrieval, webhook signature checks.

## Product
- **Positioning:** flat price, unlimited seats, unlimited AI + live chat resolutions. Plans: Free / Pro **$29** / Business **$89** / Agency **$249** (see Phase 11; founding-member prices $21 / $72 / $199). BYOK AI key on Free/Pro, so our AI cost there is $0.
- **Free:** unlimited seats, 1 widget, ≤20 indexed knowledge pages, "Powered by Ostel" badge always shown, email + webhook alerts.
- **Pro ($29/mo, Stripe; founding $21):** unlimited seats/widgets/knowledge pages, removable badge + custom branding, priority email/Slack escalation alerts.
- **Viral loop:** free widgets show "Powered by Ostel" linking to `https://ostel.thalorlabs.app/?ref=<workspace.referralCode>`. Store `ref` on signup as `referredByCode`.
- **Out of scope:** SSO, visual workflow builder, multi-brand permissions, analytics dashboards, mobile apps, integrations beyond Slack/webhook/email/public API. Mobile = installable PWA only (Phase 17), no app-store apps.

## Brand
- **Ostel** (by Thalor Labs), `ostel.thalorlabs.app`, small doorway (arch) SVG mark.
- Palette: Ink `#1F1B16` text, Paper `#FAF7F2` bg, Ember `#D9572B` primary/widget default, Amber `#E8A33D` Needs Human, Moss `#3E6B4F` Resolved, Stone `#8A8178` muted/borders.
- Calm, warm, hand-made. Serif headings (Fraunces), sans UI (Inter). Generous whitespace, thin borders, no gradients, no glassmorphism, no generic "AI" visuals. Mobile-responsive dashboard.

## Stack
Next.js (App Router, TS strict), Tailwind, PostgreSQL + Prisma, pgvector, SSE realtime (Postgres LISTEN/NOTIFY fan-out), Zod, Stripe, Resend. Auth: email+password and magic link with our own session table. Single Node server (Railway/Render/VPS) or Vercel Pro. `Dockerfile` + `.env.example`.

## Data model
- **User, Session** (hashed session tokens).
- **Workspace** (plan FREE|PRO, stripeCustomerId, stripeSubscriptionId, planRenewsAt, referralCode, referredByCode), **Membership** (role OWNER|ADMIN|AGENT), **Invite** (hashed token, expiry). No seat limits.
- **AiCredential** (one per workspace; provider OPENROUTER|OPENAI|ANTHROPIC; source OAUTH_PKCE|MANUAL; ciphertext/iv/authTag Bytes; keyVersion; last4; chatModel default `openai/gpt-4o-mini`; embedModel nullable; creditLimit; lastError; verifiedAt).
- **OAuthState** (state, codeVerifier, creditLimit, expiresAt 10 min, deleted after use).
- **Widget** (publicKey, primaryColor, botName, botAvatarUrl, greeting, offlineEmailCapture, showBadge, allowedOrigins[], systemPrompt).
- **KnowledgeSource** (type WEBSITE|PAGE|PDF|MARKDOWN|TEXT; url/fileName; contentHash; status QUEUED|CRAWLING|INDEXING|READY|FAILED; pageCount).
- **KnowledgeChunk** (workspaceId, sourceId, url, heading, content, tokenCount, position, generated `tsv tsvector` + GIN index, `embedding vector(1536)` nullable + HNSW index, via raw SQL migration).
- **Conversation** (status AI_HANDLING|NEEDS_HUMAN|HUMAN_HANDLING|RESOLVED; visitorId/email/name; assignedToId; escalationReason; pageUrl, referrer, userAgent, country; lastMessageAt; unreadForTeam). Index (workspaceId, status, lastMessageAt desc).
- **Message** (sender VISITOR|AI|AGENT|SYSTEM; content; citations Json; confidence; model; token counts).
- **AlertChannel** (kind EMAIL|WEBHOOK|SLACK — SLACK Pro only; target; toggles for escalation/low-confidence/offline).

## Phases

### Phase 1: Foundation
Scaffold, Prisma schema + migrations (incl. pgvector/tsvector SQL), auth (signup/login/magic link/logout), workspace creation on signup, team invites by email, app shell with nav (Inbox, Knowledge, Widget, AI Key, Team, Billing, Settings), seed script.

### Phase 2: Zero-friction AI key onboarding (Opus)
- **Path A, 1-click OpenRouter OAuth PKCE:** "Connect AI (1-Click Setup)" button, optional monthly spend cap ($5/$10/$25/custom). `code_verifier` = random 64 bytes base64url; S256 `code_challenge`. Store verifier in OAuthState; redirect to OpenRouter auth URL with `callback_url` + challenge (check docs for exact params incl. key spend-limit param). Callback checks `state`, POSTs `code` + `code_verifier` to `https://openrouter.ai/api/v1/auth/keys`, encrypts + stores the key, deletes OAuthState. If the API can't set a limit, store the cap and enforce it by checking `GET /api/v1/key` usage before each AI call.
- **Path B, "I already have an API key":** accepts OpenAI (`sk-`), Anthropic (`sk-ant-`), OpenRouter (`sk-or-`). Detect provider, verify with one cheap call, store.
- **Security:** AES-256-GCM, 32-byte `ENCRYPTION_KEY` (base64), random 12-byte IV per encryption, stored auth tag, `keyVersion` for rotation. Decrypt only server-side inside the AI call. Never return the key to a client; show `last4` only. Redact keys from logs/errors.
- **Provider adapter:** one streaming `chat()` for OpenRouter/OpenAI (OpenAI-compatible) and Anthropic (Messages API). `embed()` for OpenAI/OpenRouter only; Anthropic workspaces use full-text retrieval only.
- Model picker with cheap defaults per provider.

### Phase 3: Knowledge base ingestion
- Paste website URL → crawl same-origin: `sitemap.xml` first, fall back to link discovery, respect robots.txt, cap at plan limit (Free 20), concurrency 4, 10s timeout. Extract with `@mozilla/readability` + `linkedom`, strip nav/footer.
- Uploads: PDF (`unpdf`), Markdown, TXT. Max 10MB.
- Chunk ~500 tokens, 60-token overlap, keep heading path + source URL. Skip unchanged pages via `contentHash`.
- Background job via Postgres `jobs` table polled by a worker. No Redis. Live status in UI.
- **Retrieval:** hybrid Postgres FTS (`ts_rank`) + vector cosine when embeddings exist, RRF merge, top 6. If total ≤ 30k tokens, skip retrieval and put whole KB in context.
- Embeddings only if the workspace key supports them.

### Phase 4: AI answering + handoff
- System prompt: answer only from context, cite `[n]` → chunk URLs returned as `citations`. If not in context, say so and offer a human. Append widget `systemPrompt` for tone.
- Model ends with hidden `<confidence>0–1</confidence>`, parsed + stored. < 0.5 or "I don't know" → NEEDS_HUMAN (`low_confidence`), fire alerts.
- "Talk to a human" → NEEDS_HUMAN (`visitor_request`). Agent reply → HUMAN_HANDLING; AI stops until resolved or handed back.
- No valid key: polite fallback, NEEDS_HUMAN (`no_key`), email owner.
- Stream tokens to widget over SSE.

### Phase 5: Real-time shared inbox (Opus for realtime)
- Three panes: list | thread | visitor details (email, page URL, referrer, browser, country, first seen). One pane on mobile.
- Filters: AI Handling, Needs Human, Resolved (+ Mine). Assign, resolve, reopen, hand back to AI. Typing indicator. Unread state.
- SSE per workspace (dashboard) and per conversation (widget), fanned out via `LISTEN/NOTIFY`. Heartbeat 25s, reconnect + resume from last message id.
- Browser notifications + soft sound on NEEDS_HUMAN and new visitor messages (permission prompt in Settings).
- Alerts on escalation/low-confidence/offline: email (Resend) + signed webhook (HMAC-SHA256 header) all plans; Slack incoming webhook Pro only.

### Phase 6: Embeddable widget (`/widget.js`)
- Separate tiny build (esbuild, vanilla TS), **< 25KB gzipped**, size check in CI. Install: `<script src="https://ostel.thalorlabs.app/widget.js" data-key="PUBLIC_KEY" async></script>`.
- Shadow DOM: launcher, panel, greeting, bot name/avatar, primary color, streaming, citation links, "Talk to a human", offline email capture when no agent online and AI unavailable.
- Anonymous `visitorId` in localStorage (try/catch), resume on reload. Sends page URL + referrer.
- Public API: validate `publicKey` + `allowedOrigins`, rate limit per IP + visitor (token bucket), CORS locked to allowed origins. Key never exposed.
- Footer "Powered by Ostel" with `?ref=`; server forces it on for Free.
- Widget settings page with live preview + install snippet.

### Phase 7: Billing + plan gating
- Stripe Checkout for Pro (`STRIPE_PRICE_PRO`), Customer Portal, webhook (`checkout.session.completed`, `customer.subscription.updated/deleted`) with signature verification + idempotency.
- Single `getPlanLimits(workspace)` everywhere: widgets (1 vs ∞), knowledge pages (20 vs ∞), badge removal, Slack alerts. Upgrade prompts at each limit.

### Phase 8: Landing page + polish
- `/`: "Your website's front desk. $19/mo flat, unlimited seats, unlimited AI answers.", comparison vs Intercom per-seat + per-resolution pricing, 3-step how it works, live demo widget, pricing, FAQ (BYOK, key safety), signup CTA preserving `?ref=`.
- Onboarding checklist: connect AI → add website → customize widget → install snippet → invite team.
- Empty/loading states, error toasts, 404/500, SEO/OG tags.

### Phase 9: Ship
- Security pass: membership authz on every route, input validation, rate limits, CSRF on mutations, secure cookies, no key leakage (grep logs + client bundles for `sk-`).
- `README.md`: local setup, every env var, Neon/Postgres + pgvector, Stripe product/price/webhook, OpenRouter callback URL, Resend domain, deploy (Docker + Railway or Vercel Pro), Cloudflare DNS for `ostel.thalorlabs.app`.
- Final: all checks green, PROGRESS.md complete, list of manual steps for the user.

### Phase 10: Agency plan ($189/mo)
- New plan **AGENCY** at $189/mo (`STRIPE_PRICE_AGENCY`), above Pro. Checkout for either plan; webhook maps the Stripe price id → plan; switch Pro ↔ Agency in the Customer Portal.
- `getPlanLimits` stays the single source. Agency = everything in Pro, plus:
  - **Client workspaces:** 15 included, each inheriting the plan (one bill); extra clients $9/mo each via a Stripe quantity add-on (`STRIPE_PRICE_AGENCY_EXTRA_CLIENT`). Workspace switcher; agency owner is OWNER on every client; clients are invited to their own workspace only. Downgrade → clients beyond the plan pause (same pattern as extra widgets).
  - **Full white-label:** per-workspace brand name, logo and colors in the widget and in visitor/agent emails (sender display name), no "Ostel" text or badge anywhere visitor- or client-facing.
  - **Custom domains:** agency's own domain for the widget script/API and a branded client dashboard login, via Cloudflare for SaaS custom hostnames (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ZONE_ID`). Max 5 hostnames per agency. Domain setup page with DNS instructions + verification status.
  - **Branded client dashboard:** clients log in at the agency's domain and see the agency's logo/colors.
  - **Monthly client report email:** conversations, % answered by AI, escalations, top questions; agency branded, one email per client per month (no analytics dashboard).
  - **Clone a client setup:** copy widget settings, prompt, alert channels (not knowledge or keys) into a new client.
  - **Agency team access:** agency members can be given access to all clients or chosen ones.
  - **Exports:** conversation transcripts + captured visitor emails as CSV per client.
- **Paid extras with HARD monthly caps (pooled per agency, reset on the billing date). Costs must never exceed these, whatever the usage:**
  1. **Included AI ("Ostel AI", our platform key `PLATFORM_OPENROUTER_KEY`, model `openai/gpt-4o-mini`):** up to 5,000 AI conversations OR $15.00 of actual token cost, whichever comes first. Meter real cost per call from the provider's usage response in a `UsageLedger` table (agencyId, period, kind, units, costMicros). Guards: retrieval mode only (top 6 chunks, never whole-KB mode), max ~4k input tokens and 500 output tokens per reply, max 20 AI replies per conversation. At 80% and 100%, email the agency owner. At the cap: if the client workspace has its own AI key, switch to it automatically; otherwise offer "AI top-up: +5,000 conversations / +$15 cost for $25" (`STRIPE_PRICE_AI_TOPUP`, one-time) and meanwhile hand chats to humans (NEEDS_HUMAN, reason `ai_quota`). Never exceed the cap.
  2. **SMS escalation alerts (Twilio, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`):** 300 texts/month per agency. Over the cap → email alerts only, plus "+300 texts for $10" top-up (`STRIPE_PRICE_SMS_TOPUP`). Agent phone numbers verified by a code before use.
  3. **Client sending domains (Resend domains API):** emails to visitors/agents sent from each client's own verified domain; max 1 domain per client workspace.
  4. **Email channel:** one inbound support address per client workspace (Resend inbound) that lands in the same shared inbox; AI drafts answers using the same quota as (1). Max 1 inbox per client.
  5. **15 client workspaces** (above).
  6. **Done-for-you setup:** "Book setup" button on the Agency billing page that emails the owner (`SUPPORT_EMAIL`) — manual service, no code beyond the request form.
- Not included: WhatsApp/voice/phone calls, rebilling clients through Ostel, unlimited AI.
- Landing + Billing pages: Free / Pro $19 / Agency $189, with the caps written plainly ("up to 5,000 AI conversations/month included, then your own key or a top-up"). Usage meter on the Agency billing page.
- Tests: client cap + extras, white-label on/off, price-id → plan mapping, custom-hostname ownership checks, and **quota enforcement** (AI stops exactly at 5,000 conversations or $15, falls back to own key, top-up raises the cap once; SMS stops at 300).

### Phase 11: Pricing update — Business tier + founding members
- **Prices:** Pro $29/mo, new **Business** $89/mo, Agency $249/mo (was $189). Update `getPlanLimits`, the landing page (hero line becomes "$29/mo flat, unlimited seats, unlimited AI answers"; comparison table; FAQ), Billing page, emails, README and Phase 10 copy. Order everywhere: Free / Pro / Business / Agency.
- **Business ($89, `STRIPE_PRICE_BUSINESS`)** = everything in Pro, plus capped extras reusing the Phase 10 quota system (pooled per workspace, reset on the billing date, never exceeded):
  - Included Ostel AI, no key needed: up to **1,500 AI conversations or $5.00 of token cost**, whichever first; same guards, 80/100% emails, own-key fallback and AI top-up as Agency.
  - **100 SMS** escalation alerts/month (same top-up).
  - Email channel: **1** inbound support address. Sending from **1** verified own domain.
  - Full white-label for that one business (no Ostel name visitor-facing). Custom domain for the widget: **1** hostname.
  - Monthly report email, CSV exports, "Book setup" button.
  - No client workspaces (that stays Agency-only).
- **Founding members:** the first **100 paying workspaces in total** (any paid plan) get founding prices **locked for as long as their subscription stays active**: Pro $21, Business $72, Agency $199 (`STRIPE_PRICE_PRO_FOUNDING`, `STRIPE_PRICE_BUSINESS_FOUNDING`, `STRIPE_PRICE_AGENCY_FOUNDING`, plus `STRIPE_PRICE_AGENCY_EXTRA_CLIENT` unchanged).
  - A `FoundingSlot` counter claimed atomically at checkout (conditional update; reserved for 30 min while checkout is open, released on expiry; confirmed by the webhook). Never more than 100 confirmed.
  - Upgrades/downgrades between paid plans keep founding status (swap to that plan's founding price). Cancel → status lost; resubscribing pays the normal price.
  - While founding spots remain, the landing pricing cards and the Billing/upgrade page show the regular price crossed out (`<s>`, muted Stone) next to the founding price, e.g. "~~$29~~ $21/mo — founding price, X of 100 spots left"; hero/FAQ copy consistent with it. Once all are taken, only the regular price (no strikethrough). `FOUNDING_LIMIT` env (default 100).
- Webhook maps all 7 price ids → plan + founding flag.
- Tests: strikethrough rendered while spots remain and gone when sold out, price-id mapping, Business quota caps (1,500 / $5 / 100 SMS), founding counter never exceeds 100 under 50 concurrent checkouts, reservation expiry, founding status kept on plan switch and lost on cancel.

### Phase 12: Rename Bellhop → Ostel
- New product name **Ostel** (by Thalor Labs), from Latin *ostium*, "doorway". Address `ostel.thalorlabs.app`. Not launched yet, so rename everything, nothing to keep for backward compatibility.
- Replace every user-, visitor-, agency- and developer-facing "Bellhop"/"bellhop": UI copy, landing page, SEO/OG tags, emails and sender names, widget text + "Powered by Ostel" badge + `?ref=` link, install snippet (`https://ostel.thalorlabs.app/widget.js`), webhook signature header (`Ostel-Signature`), README, `.env.example`, Dockerfile labels, package name, PROGRESS/DECISIONS, and this file's title/brand section. "Bellhop AI" (included AI) becomes "Ostel AI".
- Brand mark: replace the bell SVG with a simple doorway/arch mark in the existing palette (Ember on Paper), same calm hand-made style. Favicon + OG image to match.
- Keep the git repo/folder name as is (the owner can rename the GitHub repo later).
- Rename internal identifiers only where they show up to users or in public APIs; don't churn internal code names for their own sake.
- Done when `grep -ri bellhop` across the repo (excluding .git, node_modules, migration history and DECISIONS history notes) returns nothing user-facing, all checks pass, and widget size still < 25KB.

### Phase 13: Beginner-friendly onboarding + clearer AI allowance
**A. AI allowance (one simple "AI allowance" per plan)**
- Business: **2,000 AI conversations or $8.00** of token cost per month, whichever first (was 1,500 / $5). Agency: **5,000 or $20.00** (was 5,000 / $15; now 5,500 credits, see Phase 19). Same hard-cap system, never exceeded.
- Show customers ONE number: an "AI allowance" bar = the higher of conversations-used % and cost-used %. Copy everywhere (pricing cards, Billing, 80%/100% emails, FAQ): "About 2,000 typical chats a month. Very long chats or automated/bulk use count more, so heavy use can reach the allowance sooner." Billing shows the bar plus "≈ N typical chats left" (remaining cost ÷ the workspace's average cost per conversation this month, floor 0, never above the conversation cap left).
- When the allowance runs out the widget never errors: visitors see "Let me connect you with the team" (existing `ai_quota` hand-off), the owner gets the email with three plain options: add a top-up, connect your own AI key (link to the AI key flow), or wait until <reset date>.
- Abuse guard for automated use: per-visitor limit of 30 AI replies/hour and per-workspace burst limit of 300 AI replies/hour on included AI (beyond that, hand to humans, log it). Doesn't apply to own-key usage.
**B. Plan cards in plain language (landing + Billing + upgrade prompts)**
- Each card (Free included) gets: a one-line "Best for…" in everyday words (e.g. Free: "Trying Ostel on one website, no card needed"), 4–6 benefit bullets with no jargon, and a "What do these mean?" toggle that explains terms in one sentence each (team seats, knowledge pages, AI key, badge, white-label, sending domain, custom domain, escalation texts, client workspaces).
- A "Which plan fits me?" helper above the cards: 3 tap questions (Do you manage websites for clients? / Do you want AI included without setting anything up? / Do you need your own branding and emails?) → highlights one plan with a one-sentence why. Works without JS as a short guide.
- The plan a visitor clicks is carried into signup (`?plan=`) and shown there, e.g. "You'll start free and can upgrade to Business in one click after setup").
**C. Signup that learns about the customer (short, all optional except the first)**
- After account creation, one friendly screen: website address; what the business does (pick from ~10 categories + Other); team size (just me / 2–5 / 6–20 / 20+); roughly how many website visitors per month (don't know / <1k / 1k–10k / 10k–50k / 50k+); "Do you already use an AI service like ChatGPT/OpenAI, Claude or OpenRouter?" (yes / no / not sure). Store on Workspace as `profile` JSON. Skippable.
- Use it: prefill the knowledge step with the website; suggest a plan (e.g. 50k+ visitors or no AI account → Business; manages clients → Agency) with a gentle upgrade card; pick a starter widget greeting by business category.
**D. Plan-aware setup checklist with "why this matters" explanations**
- Free/Pro: Connect AI → Add your website → Make the chat look like you → Put it on your site → Invite your team.
- Business: skip "Connect AI" (show "AI is included ✓"), add "Set up your support email" and "Send emails from your own domain" (optional).
- Agency: add "Add your first client" and "Brand your client login"; AI included.
- Every step gets a short plain explanation ("What this does / why it matters / how long: ~2 min") behind a "Learn more" toggle, and the install step shows copy-paste instructions for common site builders (WordPress, Wix, Squarespace, Shopify, Webflow, plain HTML).
**E. "Do you have an AI key?" flow (Free/Pro and own-key fallback)**
- First screen asks in plain words: "Ostel needs an AI service to write answers. Do you already have one?" → **Yes** → paste your key (OpenAI/Anthropic/OpenRouter, existing Path B) with "Where do I find my key?" help per provider. **No / not sure** → "Get one in 1 click" (existing OpenRouter OAuth): explain in two sentences that a popup lets them create a free OpenRouter account and approve Ostel, then the key is filled in automatically; mention OpenRouter needs a few dollars of credit for paid models and suggest the $5 monthly spend cap. Also offer "Skip setting up AI — get Business with AI included" link.
- After connecting, a test question is sent automatically and the answer shown ("It works!").
- Tests: allowance bar picks the higher %, "chats left" math, new Business/Agency caps, burst limits, plan helper mapping, `?plan=` carried through signup, checklist steps per plan, profile saved + plan suggestion rules.

### Phase 14: AI credits (customer-facing unit for included AI)
- Replace "conversations or $X" everywhere customers see it with **AI credits**: Business **2,000 AI credits/month**, Agency **5,500** (pooled across clients; was 5,000). Copy: "**2,000 AI credits/month** — about 2,000 chats. Longer chats use a little more." Never show dollars or tokens for the allowance (pricing cards, "What do these mean?", Billing, 80/100% emails, FAQ, upgrade prompts). The "What do these mean?" entry for AI credits: "1 credit ≈ 1 typical chat. Very long or complex chats use 2–3. ≈ 20 million tokens of AI processing a month on Business."
- Internals: **1 credit = $0.004 of real AI cost**. A conversation uses at least 1 credit on its first AI reply, then 1 more each time its cumulative cost passes the next $0.004. So the hard caps stay exactly $8 (Business) / $20 (Agency) and become a single limit (drop the separate conversation-count cap). Keep the reserve-then-settle logic, guards, burst limits, own-key fallback and `ai_quota` hand-off unchanged.
- Billing: one bar "1,240 of 2,000 AI credits used", plus "≈ N chats left" (remaining credits ÷ this month's average credits per chat).
- AI top-up becomes **+3,000 AI credits for $25** (max cost $12) on both plans; update the Stripe product name in README/PROGRESS.
- Migrate existing ledger data/limits cleanly (not launched, so a simple migration is fine).
- Tests: credit charging per conversation (1 minimum, steps at each $0.004), cap stops exactly at 2,000 / 5,500 credits, top-up adds 3,000 once per payment, no "$" or "token" text in allowance copy (except the one tokens note in "What do these mean?").

### Phase 15: Beginner wins
- **"Try it on your website" (landing page, before signup):** visitor enters a URL → we fetch up to 5 same-origin pages (sitemap/links, robots.txt respected, 10s timeout), chunk in memory (no DB rows), and open a demo chat that answers only from those pages with citations, using the platform key and the cheapest model. Hard limits: 1 demo per IP per day, 5 questions per demo, max 500 output tokens per reply, and a global daily spend cap `DEMO_DAILY_BUDGET_USD` (default 1.00) metered in the UsageLedger; when hit, show "Demo is busy, sign up free to try it on your site". Ends with a "Sign up and keep this setup" button that carries the URL into /welcome.
- **"Questions Ostel couldn't answer":** a page listing visitor questions that ended as low_confidence / no-answer escalations, grouped by similarity (simple normalized text + FTS similarity), with counts. Each has "Add the answer": owner types the answer → saved as a TEXT knowledge source titled with the question → indexed → the question is marked resolved. Badge count in nav.
- **Industry starters:** ~10 templates (restaurant, salon/spa, contractor/home services, online store, clinic/dental, law/accounting, real estate, fitness, education/coaching, software/SaaS, other) setting greeting, tone systemPrompt, and 3–4 quick-question buttons in the widget. Chosen from the /welcome business category, changeable on the Widget page. Widget gets quick-question buttons (keep < 25KB gzipped).
- **Weekly summary email** (opt-out in Settings, owners/admins): chats answered by AI, sent to team, top 5 questions, top unanswered question with an "Add the answer" link. Plain language, mobile friendly. Agency: per client, white-labeled.
- Tests: demo limits + budget cap, unanswered grouping + "add answer" creates a source and resolves, template application, weekly email content.

### Phase 16: Expert tools
- **Saved replies:** per-workspace library (title + text, variables {visitor_name}, {agent_name}); insert with "/" in the reply box. **Keyboard shortcuts** in the inbox (j/k next/prev, r reply, e resolve, a assign to me, h hand back to AI, ? shows the list).
- **Public REST API v1** with per-workspace API keys (hashed, shown once, scoped read/write, revocable, rate-limited): list/get conversations and messages, send an agent reply, resolve/reopen, list/add knowledge sources (URL/TEXT), get usage. **Outgoing event webhooks** (reuse the HMAC `Ostel-Signature`): conversation.created, conversation.needs_human, message.created, conversation.resolved, with retries + a delivery log. Docs page at /docs/api (curl examples, Zapier/Make "Webhooks" how-to).
- **Model choice** on own-key workspaces (any plan): pick from a short vetted list per provider plus "custom model id" for OpenRouter; show a plain note on cost/quality. Included Ostel AI stays on the default model.
- Tests: API auth/scopes/rate limits, webhook signing + retry, saved-reply variables, model allow-list.

### Phase 17: Phone inbox + languages
- **Installable phone inbox (PWA):** manifest, icons (doorway mark), offline shell, "Add to home screen" prompt in Settings; mobile-first inbox already exists, polish tap targets. **Web Push** notifications (VAPID keys `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`) for needs-human and new visitor messages, per-user toggle, works on Android and iOS 16.4+ home-screen apps. Note in Product: this replaces "mobile apps" in Out of scope (PWA only, no app stores).
- **Automatic language matching:** detect the visitor's language from their message (and browser language as a hint); the AI answers in that language while citing the original pages; agent sees the visitor's message plus an "Auto-translate" toggle that shows an English (or agent's language) translation and can translate the agent's reply before sending (translation uses the same AI source and counts toward credits/own key). Widget UI strings localized for the top ~10 languages.
- Tests: push subscription save/send (mocked), language detection fallback, translated reply path.

### Phase 18: Performance + reliability (no bottlenecks)
- **Connection pooling:** app queries through a pooled URL (`DATABASE_URL`, e.g. Neon/PgBouncer pooler), Prisma `directUrl` (`DIRECT_DATABASE_URL`) for migrations, and ONE dedicated direct connection per server process for LISTEN/NOTIFY fan-out (never one per SSE client). Document both URLs.
- **Separate worker process:** crawling/indexing/emails/reports/webhook deliveries run in `npm run worker` (own Docker CMD / Railway service), not in the web process; web keeps serving chats even if a big crawl runs. Job retries with backoff, dead-letter status, per-workspace crawl concurrency.
- **CDN + caching:** `widget.js` and static assets served with long-lived immutable cache headers and a versioned URL; document Cloudflare proxy/cache rules for ostel.thalorlabs.app. Public widget config endpoint cached briefly (e.g. 60s, purged on save).
- **Load test:** k6 scripts in `loadtest/` for (a) 1,000 concurrent widget SSE connections with messages, (b) 200 dashboard SSE agents, (c) widget config/API bursts. Run what's possible locally, fix the first bottlenecks found (indexes, N+1 queries, heartbeat cost, memory per SSE), record results + limits in `PERFORMANCE.md`.
- **Monitoring + backups:** `/api/health` (DB + worker heartbeat), optional Sentry (`SENTRY_DSN`) for server/client errors with key redaction, structured logs, uptime-check how-to (e.g. Better Stack/UptimeRobot free tier), daily database backup guidance + a `scripts/backup.sh` (pg_dump to S3-compatible storage, optional env) and a restore test note.
- Tests: health endpoint, worker job retry/dead-letter, single LISTEN connection under many SSE clients.

### Phase 19: Two-step login
- TOTP two-step login (authenticator apps) for any user, **required for workspace owners on paid plans** (grace period 7 days with a banner). Setup with QR code + 10 one-time backup codes (hashed). Remember this device for 30 days (signed cookie). Recovery path: backup code, or owner email + support request. Also step-up (re-enter code) before viewing/replacing AI keys, changing billing, or creating API keys.
- Tests: TOTP verify window, backup code single use, owner enforcement after grace, step-up on sensitive actions.
- **Also in this phase (done early, Dec 6):** Agency AI allowance 5,000 → **5,500 AI credits/month** (max cost $22). Update getPlanLimits, all copy (pricing cards, "What do these mean?", FAQ, Billing, emails, landing), the Phase 13/14 numbers in this file, and the cap tests (stops exactly at 5,500).

### Phase 20: Owner console (business dashboard, statements, costs + people planner)
**Access:** `/owner`, visible and reachable only by the platform owner: user ids/emails in `OWNER_EMAILS` env, two-step login required (Phase 19), every request re-checked server-side, 404 for everyone else (don't reveal it exists). Never shown in customer/agency/client navigation or white-labeled hosts. Installable on the phone via the Phase 17 PWA (own manifest scope + start URL `/owner`). Shows totals and trends only — no reading of customers' chat contents.

**Live money + growth (mobile-first, auto-refresh via SSE):**
- MRR by plan (Free/Pro/Business/Agency + founding vs regular), extra Agency clients, top-ups, refunds; founding spots left.
- Month-to-date income, costs and profit + margin; daily/weekly/monthly charts (simple SVG/charts, no heavy deps).
- Growth: signups, free→paid conversions, upgrades/downgrades, cancellations with reasons, active workspaces/agencies, chats handled, AI answer rate.
- Per customer: what they pay vs what they cost (AI, SMS, email, est. hosting share), near-cap list, unprofitable list, suspected abuse (burst-limit hits).
- Health: error rate, failed jobs/webhook deliveries, failed payments, uptime (from /api/health + Sentry if configured), slow endpoints.
- Feedback: in-app "Send feedback" button (all users), cancellation reason box (Billing), plus feedback/complaints list. Dogfood: Ostel's own widget on the landing page routes to an owner workspace (`OSTEL_OWN_WIDGET_KEY`).

**Data sources (read-only keys pasted once on an `/owner/connections` page, stored encrypted like AI keys; each optional, with "last synced" status):**
- Stripe: payments, fees (balance transactions), refunds, disputes — exact. Also webhooks already received.
- Square (optional, for other income): payments + fees.
- OpenRouter: platform key usage/credits — exact AI spend (cross-check with UsageLedger).
- Twilio: usage records — exact SMS spend.
- Railway: usage/estimated cost via its public API if available; otherwise a manual monthly hosting entry. Check official docs first (rule 5) and log what's possible in DECISIONS.md.
- Hourly sync job in the worker (Phase 18), idempotent, with a manual "Sync now".

**Costs you can add:** recurring (monthly/yearly, start + optional end date) and one-time costs with categories (Hosting, AI, Messaging, Email, Tools/Software, Marketing, Legal/Accounting, Contractors, Employees, Other). Pre-seed known fixed costs as editable entries (Resend Pro, Twilio number + 10DLC, Cloudflare, Sentry, uptime monitor, backup storage, Claude/Gemini subscriptions) with $0 placeholders the owner fills in.

**People costs + planner (estimates, not payroll):**
- Employees: salary or hourly × hours; employer taxes as editable settings with defaults (Social Security + Medicare 7.65%; FUTA 0.6% of first $7,000/yr; state unemployment rate + wage base entered by the owner), benefits $/mo, payroll-service fee. Contractors (1099): rate only, no employer taxes. Show "true monthly cost" per person.
- "Can I afford this?" what-ifs: add a hypothetical hire/cost → new monthly profit, margin, break-even customers, and "customers needed to cover it" per plan (using current average profit per customer by plan). Safe payroll budget given a target margin (default 40%) and cash runway months (owner enters cash on hand). Scenarios can be saved and compared, then "make real" to add them as actual costs.
- Clear note on every people screen: estimates only; real payroll and tax filing via a payroll service and accountant; rates are editable settings.

**Monthly statements:** generated on the 1st (worker), plus live month-to-date: income (by plan, extra clients, top-ups, minus refunds/disputes), costs (by category, exact where synced, fixed entries, people), profit, margin, change vs last month. Email to owner as PDF + CSV; downloadable history; QuickBooks/Wave-friendly CSV export. Label: "Management report — not a tax document."

**Owner alerts (Web Push from Phase 17 + email; each toggleable, quiet hours):** new paid customer, upgrade, cancellation (with reason), failed payment, dispute/chargeback, refund; AI spend spike (hourly platform spend > configurable threshold or > 3× trailing average), demo budget hit, burst-limit/abuse hits; error spike, health check failing, worker stalled, webhook delivery failures; new feedback/complaint. Daily summary push at a chosen time: "+3 signups, $412 income, $9 costs, 1 issue."

**Tests:** owner-only access (404 for others, 2FA required), MRR/profit math incl. founding prices and refunds, people cost math (FICA, FUTA cap, state rate, contractor), what-if/break-even math, statement totals match ledger + synced data, sync idempotency, alert thresholds.

## Env vars
`DATABASE_URL, APP_URL, ENCRYPTION_KEY, SESSION_SECRET, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_PRO, STRIPE_PRICE_BUSINESS, STRIPE_PRICE_PRO_FOUNDING, STRIPE_PRICE_BUSINESS_FOUNDING, STRIPE_PRICE_AGENCY_FOUNDING, FOUNDING_LIMIT, STRIPE_PRICE_AGENCY, STRIPE_PRICE_AGENCY_EXTRA_CLIENT, STRIPE_PRICE_AI_TOPUP, STRIPE_PRICE_SMS_TOPUP, PLATFORM_OPENROUTER_KEY, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ZONE_ID, SUPPORT_EMAIL, OWNER_EMAILS, OSTEL_OWN_WIDGET_KEY, RESEND_API_KEY, EMAIL_FROM`

## Definition of done
New user signs up, connects AI in one click, indexes their site, pastes the script tag, gets cited AI answers. Visitor escalates to a human who is alerted and replies live from the inbox. Free limits + badge enforced. Pro checkout unlocks everything. Typecheck, lint, tests, widget size check all pass.

## Dev environment notes
- Local Postgres 16 + pgvector: `service postgresql start`; DB `ostel`, user/pass `postgres/postgres`.
- See `DECISIONS.md` for choices made along the way.

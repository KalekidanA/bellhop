# Decisions

- **Prisma 7.10 (stable)** with the `prisma-client` generator (output `src/generated/prisma`) and `@prisma/adapter-pg`. Prisma 8 is still RC. `pg` doubles as the LISTEN/NOTIFY client later.
- **pgvector + tsvector via raw SQL** in the init migration. `tsv` is a generated column (`heading + content`, English config). The GIN index is declared in the schema; the HNSW index can't be, so `prisma migrate diff` shows `DROP INDEX "KnowledgeChunk_embedding_idx"` and `tsv DROP DEFAULT`. **When creating future migrations, delete those two statements from the generated SQL.**
- **Passwords:** Node `scrypt` (N=16384, r=8, p=1), self-describing format `scrypt$N$r$p$salt$hash`. No bcrypt dep.
- **Session/magic-link/invite tokens:** 32 random bytes in the cookie/link; DB stores `HMAC-SHA256(SESSION_SECRET, token)`. A DB leak alone can't forge sessions.
- **Magic link** opens a confirm page that POSTs, so email link scanners can't burn the token. 15-min TTL, single use. Magic link is sign-in only for existing accounts; the response is identical whether or not the email exists.
- **Mutations use Server Actions.** Next.js checks Origin vs Host on Server Actions (CSRF); cookies are `SameSite=Lax`, `HttpOnly`, `Secure` in production.
- **Dashboard routes** live at top level (`/inbox`, `/knowledge`, `/widget`, `/ai-key`, `/team`, `/billing`, `/settings`); `/` is marketing.
- **Referral:** `src/proxy.ts` stores `?ref=` in a 30-day `bh_ref` cookie on any page; signup uses the form field or cookie, and only saves it if it matches a real workspace.
- **Each new workspace gets one default widget** (public key `pk_…`) so the install snippet exists from day one.
- **Active workspace** is stored on the session; users with several memberships can switch in Settings.
- **Email:** Resend REST API via `fetch` (no SDK). Without `RESEND_API_KEY`, dev prints emails to the server log; production throws.
- **Roles:** Owner > Admin > Agent. Admins invite/remove agents; only the Owner changes roles or removes admins. Owner can't be removed.
- **Docker:** Next `standalone` output; container runs `prisma migrate deploy` then `server.js`.

## Phase 2 — AI keys
- **OpenRouter docs unreachable from the build sandbox** (host blocked). Flow taken from OpenRouter's PKCE guide via search results: `GET https://openrouter.ai/auth?callback_url=…&code_challenge=…&code_challenge_method=S256`, then `POST /api/v1/auth/keys` with `{code, code_verifier, code_challenge_method}` → `{key}`. Re-check against the live docs before launch.
- **No spend-limit param on the auth URL**, so the cap is stored in `AiCredential.creditLimit` and enforced before each AI call from `GET /api/v1/key` (`usage_monthly`, falling back to `usage`), cached 60s per credential. If that check fails (network), the call proceeds rather than blocking support.
- **OAuth `state` travels inside `callback_url`** (`/api/ai/openrouter/callback?state=…`) since OpenRouter only appends `code`. State row is deleted on first hit (single use), expires in 10 min, and the callback also requires a logged-in Owner/Admin of that workspace.
- **Encryption:** AES-256-GCM, random 12-byte IV, auth tag stored, AAD = `aicred:<workspaceId>` so a ciphertext can't be moved to another workspace. `keyVersion` + `ENCRYPTION_KEY_V<n>` env vars for rotation.
- **Decryption lives only in `src/lib/ai/credentials.ts` (`server-only`).** The UI reads `last4` via an explicit `select`; ciphertext never leaves the server. Errors stored in `lastError` pass through `redactSecrets`.
- **Anthropic calls use the official `@anthropic-ai/sdk`**; OpenAI/OpenRouter share one ~40-line OpenAI-compatible `fetch` + SSE parser (no `openai` dep). Anthropic runs with `output_config.effort: "low"` for fast support replies; a `refusal` stop reason is surfaced as `refused` so Phase 4 can hand the chat to a human.
- **Default models:** OpenRouter `openai/gpt-4o-mini`, OpenAI `gpt-4o-mini`, Anthropic `claude-haiku-5-5`. OpenRouter/OpenAI also accept any model id (validated by pattern); Anthropic is limited to the list. Embeddings: `text-embedding-3-small` (1536 dims) for OpenAI/OpenRouter, none for Anthropic.
- **Key verification** is a free call: OpenAI `GET /v1/models`, Anthropic `models.list`, OpenRouter `GET /api/v1/key`.

## Phase 3 — Knowledge base
- **Jobs:** `Job` table claimed with `UPDATE … FOR UPDATE SKIP LOCKED`, polled every 2s by a worker started from `src/instrumentation.ts` (one Node server, no extra process). 3 attempts with backoff; RUNNING jobs older than 15 min are reclaimed. Kinds: `index_source`, `embed_workspace`.
- **Crawler:** robots.txt (own group or `*`, longest match, `*`/`$`), sitemap.xml + robots `Sitemap:` (index files one level, max 10), link discovery only when no sitemap. Same origin, 5 MB body cap, redirects followed by hand so every hop passes the SSRF check (private/loopback/link-local IPs blocked; `ALLOW_PRIVATE_CRAWL=1` for local tests). DNS rebinding between check and connect is not covered (Phase 9 could pin the IP). Hard cap of 1,000 pages per crawl even on Pro.
- **Extraction:** nav/header/footer/aside/forms removed, then Readability; short pages (Readability gives up under ~200 chars) fall back to `<main>`/body. Output is text with `#` headings so chunks keep a heading path.
- **Chunking:** tokens ≈ chars/4 (no tokenizer dep). Units = paragraphs → sentences → words, each ≤ 440 tokens so chunk + 60-token overlap stays ≤ 500. Chunks never cross a heading.
- **Unchanged pages:** each chunk stores its page's SHA-256; a page with the same hash is skipped, so its chunks (and embeddings) are kept. Pages gone from the site lose their chunks.
- **Page limit:** `getPlanLimits(workspace)` in `src/lib/plan.ts`. Pages = sum of `pageCount` (one per crawled page or uploaded file). The crawler stops at the remaining allowance and notes it on the source.
- **Embeddings:** a separate `embed_workspace` job after every index and on every key save, batches of 64, only for chunks with no embedding. No key / spend cap / Anthropic → skipped quietly; provider errors go to `recordAiError`.
- **Retrieval:** total ≤ 30k tokens → whole KB. Otherwise top 24 from FTS (`to_tsquery` of OR'd words, `ts_rank`) and top 24 by cosine (`<=>`, HNSW), fused with RRF (k = 60), top 6.
- **Uploads:** server action with `bodySizeLimit` and `proxyClientMaxBodySize` at 11 MB. Text is extracted at upload and kept in `KnowledgeSource.content` for re-indexing. PDFs: unpdf, max 500 pages, 30s timeout, no OCR. Re-uploading a file with the same name replaces it.

## Phase 4 — AI answering + handoff
- **No migration needed:** the Phase 1 schema already had everything (`Message.citations/confidence/model/tokens`, `Conversation.escalationReason`).
- **Prompt:** rules first, then the widget's `systemPrompt` as tone only ("never overrides the rules"), then `<context>` with `<source id="n" url title>` blocks. Last 12 turns are sent; system notes are dropped and same-role runs merged so Anthropic gets alternating turns.
- **Citations** keep only the `[n]` numbers the answer actually uses; `[n]` stays in the text for the widget to link.
- **Confidence:** a streaming filter holds back any tail that could start `<confidence>` and hides everything from the tag on. A missing tag stores `null` and does not escalate by itself; the "I don't know" phrase check still can.
- **Who answers:** the AI answers only in AI_HANDLING (or RESOLVED, which a new visitor message reopens to the AI). In NEEDS_HUMAN and HUMAN_HANDLING the AI stays quiet until an agent hands back. If an agent takes over mid-stream, the draft is discarded.
- **Escalation reasons:** `low_confidence`, `visitor_request`, `no_key`, `spend_cap`, `key_error`, plus `ai_error` (provider failure/empty answer) and `refused`. Escalation happens once per transition (conditional `updateMany`), posts a SYSTEM note to the visitor and queues alerts.
- **Low-confidence answers are still shown** (they usually say "I don't know, want a human?"), then the chat escalates.
- **Alerts go through the jobs queue** (`notify_escalation`) so emails are retried. Recipients: EMAIL alert channels with the matching toggle; owners are added for key problems (`no_key`, `spend_cap`, `key_error`) or when no channel exists.
- **Generation runs in `after()`** in the POST route, serialized per conversation in-process. Fine on one Node server; Phase 5's LISTEN/NOTIFY covers fan-out across replicas, but generation stays on the server that took the message.
- **Visitor auth = `visitorId`** (random, 8–64 url-safe chars) must match the conversation for both routes. Origins outside a non-empty `allowedOrigins` get 403; allowed ones get CORS headers. Rate limiting is Phase 6.
- **Fake provider:** `BELLHOP_FAKE_AI_URL` redirects OpenAI-compatible calls in non-production only, so tests run the real adapter + SSE parser.

## Phase 5 — Realtime inbox + alerts
- **LISTEN/NOTIFY on one channel (`bellhop_events`)** with plain `pg` clients: one LISTEN connection and one publisher connection per server. A single publisher plus a promise chain keeps this process's events in order (deltas!); incoming notifications are handled one at a time for the same reason. Every event, local ones included, goes through Postgres. `DATABASE_URL` must allow session-level LISTEN (direct or session-mode pooler, not a transaction pooler).
- **Payload limit (8000 bytes):** envelope `{w, c, e}` / `{w, s}`. A message event that doesn't fit becomes `{ref: {messageId, draftId}}` and receivers load it from the DB; an oversized delta is split into in-order parts (never inside a surrogate pair). Malformed payloads are ignored.
- **Missed events:** if the LISTEN connection drops, every SSE stream on that server closes; the widget resumes with `Last-Event-ID`, the inbox re-syncs on `ready`. SSE routes wait for LISTEN before replaying from the DB, so nothing falls between replay and live (503 + retry if Postgres is down).
- **Inbox list updates** are `summary` events (one row, preview ≤ 140 chars) published after every change, not diffs; the client drops rows that no longer match its filter.
- **Filters:** "Needs human" includes HUMAN_HANDLING (chats a teammate is on), so open human work lives in one tab. "Mine" = assigned to me. Replying assigns the chat to the replier if unassigned. Reopen → HUMAN_HANDLING if assigned, else NEEDS_HUMAN, without alerts.
- **Unread** stays workspace-level (`unreadForTeam`), cleared when anyone opens the chat.
- **Presence:** the inbox stream heartbeat (25s) bumps `Membership.lastSeenAt`; "online" = seen in the last 60s. Offline alerts fire when a visitor writes in a chat waiting for a human and nobody is online, at most once per 30 min per chat (`Conversation.offlineAlertedAt`).
- **Typing:** ephemeral `typing` events, never stored. Agents via a server action, visitors via `POST …/conversations/:id/typing`. The widget stream only forwards agent typing.
- **Notifications:** one SSE connection in the dashboard layout (`RealtimeProvider`), so notifications fire on any dashboard page. Browser notification + WebAudio chime (no audio file) on NEEDS_HUMAN and visitor messages unless you're looking at that chat. Preferences are per browser (localStorage).
- **Webhook signing:** Stripe-style `Bellhop-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, "t.body")>`, 5-min tolerance, constant-time compare, several `v1` allowed. Also `Bellhop-Event` and `Bellhop-Delivery` (stable event id across retries, for idempotency). Secret `whsec_…` shown once (plus "New secret"), stored sealed with AES-256-GCM (`sealString`, AAD = channel id).
- **Deliveries:** `notify_escalation` fans out to one `deliver_alert` job per email address / webhook / Slack channel, so a failing endpoint retries alone (3 attempts, backoff). Webhook/Slack URLs pass the SSRF check at save and send, redirects aren't followed, 10s timeout, non-2xx = failure. Slack is checked against the plan at save, fan-out and send. Webhooks must be https in production.
- **Playwright** pinned as a dev dependency (1.63.0) for `scripts/phase5-e2e.ts`; it isn't run in CI yet (needs the fake AI + dev server).

## Phase 6 — Embeddable widget
- **No migration:** the Widget model already had every setting.
- **Build:** esbuild (dev dep) bundles `widget/widget.ts` to `public/widget.js` as one minified IIFE (ES2019). `scripts/build-widget.mjs` fails at ≥ 25 KB gzipped; CI runs it. The file is generated, not committed. Served with `Cache-Control: max-age=300` so fixes reach customer sites fast.
- **Open Shadow DOM** (not closed): styles are still isolated, and tests/assistive tech can reach it. Everything is built with DOM APIs and `textContent`; no `innerHTML` with message data. Only http(s) URLs become links/avatars.
- **Config route** `GET …/config` returns appearance + `teamOnline` + `aiAvailable` (credential exists and no `lastError`). Nothing secret (no key, system prompt or origins).
- **Offline email capture** shows when capture is on, nobody is online, no email was given yet, and the AI can't answer (no usable key, or the chat is waiting for a human). The email is required to send and rides on the message (`visitorEmail`); the existing offline alert then fires.
- **Resume:** `visitorId` (random hex) + `{conversationId, lastActivity, email, open}` per key in localStorage, wrapped in try/catch. On reload the stream replays history; native EventSource reconnects use Last-Event-ID; if it gives up (non-200) we reconnect with `?after=` and backoff to 60s. Auto-connect on page load only for chats active in the last 24h, otherwise when the panel opens. Drafts are dropped on `ready` and a delta for an unknown draft creates its bubble.
- **CORS:** an empty `allowedOrigins` means any site may use the widget (zero-setup install; the settings page says so). Once origins are listed, others get 403 and no CORS headers. All public routes answer preflight (`Max-Age` 600). Origins are normalized from whatever the user types (`example.com` → `https://example.com`).
- **Rate limits:** in-memory token buckets (`src/lib/rate-limit.ts`, bounded to 50k keys per limiter), per IP and per visitor: messages 30 burst/1 per 5s per IP and 10 burst/1 per 6s per visitor; stream, typing and config have looser buckets. Per process, so N replicas allow N× (fine for one server; move to Postgres/Redis if scaled). IP = `x-real-ip`, else the last `x-forwarded-for` hop (set by the nearest proxy); Phase 9 should confirm this per host.
- **Badge:** the server forces it on for Free both in the config response and on save (`showBadge || !removeBadge`); the toggle is disabled on Free.
- **Live preview** loads the real `widget.js` with `data-preview data-target="#…"`: it mounts inside the box (absolute, not fixed), opens by default, and takes unsaved settings via `bellhop:config` window events. Preview chats are real conversations. `bellhop:unmount` closes its stream on navigation.
- **Playwright** for Phase 6 is `scripts/phase6-e2e.ts` (not in CI yet, like Phase 5).

## Phase 7 — Billing + plan gating
- **No Stripe SDK:** two form-encoded POSTs via `fetch` (`/v1/checkout/sessions`, `/v1/billing_portal/sessions`). No `Stripe-Version` header, so the account default applies. Stripe docs/API are blocked in the build sandbox; endpoints and params come from Stripe's docs as known plus a docs search (period end moved to `items.data[].current_period_end` in 2025-03-31.basil; we read both).
- **Signature check reuses `verifyWebhook`** (Stripe's scheme is the same `t=…,v1=…` HMAC-SHA256 over `"t.body"`, 5-min tolerance, any matching `v1`). Verified on `req.text()` before parsing.
- **Idempotency:** the `StripeEvent` row (PK = event id) is inserted in the same transaction as its effect. A duplicate hits the unique key → 200 `duplicate`; a failed apply rolls back so Stripe's retry runs it again. Unknown/irrelevant events are recorded and answered 200.
- **Ordering:** each workspace stores `stripeEventAt` (newest applied event `created`); older events are ignored. Same-second events apply in arrival order. No API re-fetch of the subscription (keeps the webhook offline-safe and testable).
- **Plan from status:** `active`, `trialing`, `past_due` = Pro (past_due keeps Pro while Stripe retries the card, with a banner); anything else = Free. `cancel_at_period_end` (or `cancel_at`) keeps Pro until Stripe sends `deleted`.
- **Linking:** Checkout sets `client_reference_id`, `metadata.workspaceId` and `subscription_data.metadata.workspaceId`, so subscription events find the workspace even if they arrive before `checkout.session.completed`. Lookup: subscription id → metadata → customer id. An old subscription ending is ignored when the workspace has since moved to a different subscription that's still Pro.
- **One customer per workspace:** the first checkout passes `customer_email` (owner's email); later checkouts reuse `stripeCustomerId`. A Pro workspace with a customer is sent to the Portal instead of a second checkout.
- **Billing is Owner-only** (checkout and portal); others see the plan read-only.
- **Downgrade behavior:** nothing is deleted. Extra widgets (all but the oldest) pause: public widget routes return 403 and `/widget` shows a notice. Badge is forced back on at serve time; Slack is checked at send; existing knowledge pages stay indexed, but new or re-crawled sources are capped at 20.
- **Widgets:** admins can add (if `canAddWidget`) and delete widgets (at least one kept; conversations survive via `SetNull`).
- **Testing:** `BELLHOP_FAKE_STRIPE_URL` (non-production only) points the client at a fake server; `scripts/phase7-e2e.ts` signs webhook payloads locally with `STRIPE_WEBHOOK_SECRET`.

## Phase 8 — Landing + polish
- **No migration.** Checklist progress is computed from existing rows, nothing stored: AI = an `AiCredential`; website = any `KnowledgeSource`; customized = a widget with `updatedAt` > `createdAt` + 1s; installed = a widget conversation whose `pageUrl` doesn't start with `APP_URL` (preview chats don't count); team = >1 member or any invite.
- **Checklist lives at `/start`** (always in the nav as "Get started"), not above the inbox, which is a full-height three-pane layout. Signup redirects there; login, magic link and invites still go to `/inbox`.
- **Demo widget:** `DEMO_WIDGET_KEY` env; in development the seed workspace's oldest widget; unset in production = no demo. Loaded with `next/script` (the widget finds its tag by `data-key`). Signup CTAs are plain `<a>` (full navigation) so the fixed demo widget doesn't follow visitors into the app. `?ref=` is validated with the same pattern as the proxy before it goes on CTAs.
- **Comparison copy:** Intercom list prices $29–$132/seat/mo (annual) + Fin $0.99/outcome, from Intercom's pricing page via search in Dec 2026; example "5 seats + 500 AI answers ≈ $640" uses the cheapest seat. Re-check before launch.
- **Toasts:** tiny event-based `toast()` + `<Toaster/>` in the dashboard layout (no dependency), used for client-side failures (inbox actions, copy snippet). Form validation errors stay inline (`FormMessage`).
- **SEO:** OG image generated with `next/og` (built in). `robots.txt` disallows dashboard paths and `/widget$` only, so crawlers rendering customer sites can still fetch `/widget.js`.

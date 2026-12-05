# Progress

- [x] **Phase 1 — Foundation:** Next 16 + Tailwind 4 + Prisma 7 scaffold, full schema + pgvector/tsvector migration, email+password and magic-link auth, own session table, workspace on signup (with referral), team invites, app shell + nav, seed, Dockerfile, CI.
- [x] **Phase 2 — AI key onboarding:** OpenRouter 1-click PKCE (with monthly spend cap enforced via `/api/v1/key`), manual OpenAI/Anthropic/OpenRouter keys with free verification call, AES-256-GCM with key versioning, streaming `chat()` + `embed()` adapter (`src/lib/ai/provider.ts`), model picker, test-connection button, disconnect.
- [x] **Phase 3 — Knowledge ingestion + retrieval:** website crawl (sitemap → link discovery, robots.txt, concurrency 4, 10s timeout, SSRF guard), single page, PDF/MD/TXT uploads (10 MB), Readability + linkedom extraction, ~500-token chunks with 60 overlap + heading path, unchanged pages skipped by hash, Postgres `Job` table + in-process worker, embeddings when the key supports them, hybrid FTS + vector retrieval with RRF (whole KB ≤ 30k tokens), Free 20-page limit via `getPlanLimits`, Knowledge page with live status + "Try a question".
- [x] **Phase 4 — AI answering + handoff:** grounded system prompt with numbered `<source>` context + `[n]` citations (stored as `{n,url,title}`), widget tone prompt appended, hidden `<confidence>` tag parsed/stored and stripped from the stream (split-chunk safe), escalation to NEEDS_HUMAN on < 0.5 / "I don't know" / visitor request / no key / spend cap / key error / provider error / refusal, agent reply → HUMAN_HANDLING stops the AI (mid-stream drafts discarded), public message POST + per-conversation SSE routes keyed by widget `publicKey`, `notifyEscalation` (email via jobs queue), dev-only `/dev/chat` test page.
- [x] **Phase 5 — Realtime inbox + alerts:** realtime bus on Postgres LISTEN/NOTIFY (one listener + one ordered publisher per server; oversized messages sent as DB references, big deltas split; streams close on listener loss so clients resume), workspace SSE `/api/inbox/stream` (25s heartbeat doubles as presence), three-pane inbox (list | thread | visitor details, one pane on mobile) with Needs human / AI handling / Resolved + Mine, assign, resolve, reopen, hand back, live AI drafts, typing both ways, unread, browser notifications + soft chime (Settings), alert channels in Settings: email, HMAC-SHA256 signed webhooks (sealed secret, test + rotate), Slack (Pro), offline alerts, one retried job per delivery.
- [x] **Phase 6 — Embeddable widget:** `widget/widget.ts` (vanilla TS, esbuild → `public/widget.js`, ~4.8 KB gzipped, size check in CI via `npm run widget`), open Shadow DOM launcher + panel, greeting, bot name/avatar, primary color, streamed drafts, `[n]` citation links + source list, "Talk to a human", agent typing, unread dot, offline email capture, `visitorId` + conversation in localStorage with resume on reload (Last-Event-ID / `?after=`), page URL + referrer. Public `config` route, token-bucket rate limits per IP + visitor on every public route (429 + Retry-After), CORS/preflight on all public routes, badge forced on for Free with `?ref=`. Widget settings page with live preview (real widget.js) + copy-able snippet.
- [ ] Phase 7 — Billing + plan gating
- [ ] Phase 8 — Landing + polish
- [ ] Phase 9 — Security pass + README + ship

## Dev quickstart
`service postgresql start` → `cp .env.example .env` (fill ENCRYPTION_KEY, SESSION_SECRET) → `npm i` → `npx prisma migrate deploy` → `npm run db:seed` → `npm run dev`. Demo login: `demo@bellhop.dev` / `bellhop-demo`.

## Notes for next session
- Phase 6 E2E: same dev setup, then `npx tsx scripts/phase6-e2e.ts` (serves host pages on :4030/:4031). Phase 4 + 5 scripts still pass.
- `public/widget.js` is generated (gitignored): `npm run widget` builds it; `predev` and `build` run it.
- Phase 7: "Add widget" button (Free = 1) and upgrade prompt next to the locked badge toggle on `/widget`.
- Phase 5 E2E: `node scripts/fake-ai.mjs 4010` + `BELLHOP_FAKE_AI_URL=http://127.0.0.1:4010/v1 ALLOW_PRIVATE_CRAWL=1 npm run dev`, then `npx tsx scripts/phase5-e2e.ts` (Playwright; starts a webhook receiver on :4020) and `npx tsx scripts/phase4-smoke.ts`. Both pass.
- Realtime: `publish(conversationId, event)` / `publishSummary` / `subscribe` / `subscribeWorkspace` in `src/lib/realtime/bus.ts`; wire format in `envelope.ts`; event types in `events.ts` (import types from there in client code). SSE routes must `await realtimeReady()` before replaying history.
- Widget (Phase 6) should: POST `…/conversations/:id/typing {visitorId}` (throttle ~3s), show `typing` events (`from: "agent"`, `name`), resume with `Last-Event-ID`. Offline email capture can reuse `notifyOfflineIfNobodyHere` / `teamOnline` in `src/lib/alerts.ts` + `src/lib/inbox.ts`.
- Webhook receivers verify with `verifyWebhook(secret, rawBody, header)` from `src/lib/webhook-signing.ts` (document this in the README in Phase 9).
- Slack delivery was only exercised via plan gating; no real Slack webhook was called (host blocked here). Real Resend email also untested here.
- `next dev` logs a harmless `Error: aborted (ECONNRESET)` when a browser navigates away mid-SSE; not seen with `next start`.
- Placeholder pages to replace: Billing.
- AI entry point: `loadProviderCredential(workspaceId)` → `chat(cred, {system, messages})` and `embed(cred, texts)`. It throws `AiUnavailableError` with reason `no_key | spend_cap | key_error`.
- Public API (widget): `POST /api/public/widget/:publicKey/messages` `{visitorId, conversationId?, content, requestHuman?, visitorName?, visitorEmail?, pageUrl?, referrer?}` → `{conversationId, message, aiWillAnswer}`. `GET …/conversations/:id/stream?visitorId=&after=` (or `Last-Event-ID`) → SSE `ready`, `message`, `draft`, `delta`, `draft_discarded`, `status`, `typing`; 25s ping.
- The real OpenRouter round trip and live provider calls were not exercised (sandbox blocks those hosts). Register the callback `APP_URL/api/ai/openrouter/callback` when testing for real.
- Local Postgres needs `apt-get update && apt-get install postgresql-16-pgvector` in a fresh container.
- Next dev badge overlaps the sidebar "Log out" button in dev only.
- Jobs run in the Next server process (`src/instrumentation.ts`). `BELLHOP_WORKER=off` disables it on extra replicas.

# Progress

- [x] **Phase 1 — Foundation:** Next 16 + Tailwind 4 + Prisma 7 scaffold, full schema + pgvector/tsvector migration, email+password and magic-link auth, own session table, workspace on signup (with referral), team invites, app shell + nav, seed, Dockerfile, CI.
- [x] **Phase 2 — AI key onboarding:** OpenRouter 1-click PKCE (with monthly spend cap enforced via `/api/v1/key`), manual OpenAI/Anthropic/OpenRouter keys with free verification call, AES-256-GCM with key versioning, streaming `chat()` + `embed()` adapter (`src/lib/ai/provider.ts`), model picker, test-connection button, disconnect.
- [x] **Phase 3 — Knowledge ingestion + retrieval:** website crawl (sitemap → link discovery, robots.txt, concurrency 4, 10s timeout, SSRF guard), single page, PDF/MD/TXT uploads (10 MB), Readability + linkedom extraction, ~500-token chunks with 60 overlap + heading path, unchanged pages skipped by hash, Postgres `Job` table + in-process worker, embeddings when the key supports them, hybrid FTS + vector retrieval with RRF (whole KB ≤ 30k tokens), Free 20-page limit via `getPlanLimits`, Knowledge page with live status + "Try a question".
- [ ] Phase 4 — AI answering + handoff
- [ ] Phase 5 — Realtime inbox + alerts
- [ ] Phase 6 — Embeddable widget
- [ ] Phase 7 — Billing + plan gating
- [ ] Phase 8 — Landing + polish
- [ ] Phase 9 — Security pass + README + ship

## Dev quickstart
`service postgresql start` → `cp .env.example .env` (fill ENCRYPTION_KEY, SESSION_SECRET) → `npm i` → `npx prisma migrate deploy` → `npm run db:seed` → `npm run dev`. Demo login: `demo@bellhop.dev` / `bellhop-demo`.

## Notes for next session
- Placeholder pages to replace: Inbox, Billing, Widget (shows snippet only).
- AI entry point for Phases 3–4: `loadProviderCredential(workspaceId)` → `chat(cred, {system, messages})` (async iterator of `text`/`done` events) and `embed(cred, texts)`. It throws `AiUnavailableError` with reason `no_key | spend_cap | key_error`; map these to NEEDS_HUMAN. Call `recordAiError` on provider failures.
- The real OpenRouter round trip and live provider calls were not exercised (sandbox blocks those hosts). Test once with a real account: register the callback `APP_URL/api/ai/openrouter/callback`.
- Local Postgres needs `apt-get install postgresql-16-pgvector` in a fresh container.
- Next dev badge overlaps the sidebar "Log out" button in dev only.
- Phase 4 entry point: `retrieve(workspaceId, question)` in `src/lib/knowledge/retrieve.ts` → `{ mode: "whole" | "search", chunks }` (each chunk has `url`, `heading`, `content` for `[n]` citations). It never throws on AI trouble.
- Jobs run in the Next server process (`src/instrumentation.ts`). `BELLHOP_WORKER=off` disables it on extra replicas.
- Phase 3 E2E was run against a local test site (crawl to the 20-page cap, robots, uploads, search). Embeddings were checked with hand-made vectors only; a live OpenAI/OpenRouter embed call wasn't possible here.

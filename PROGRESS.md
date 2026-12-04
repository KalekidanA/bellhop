# Progress

- [x] **Phase 1 — Foundation:** Next 16 + Tailwind 4 + Prisma 7 scaffold, full schema + pgvector/tsvector migration, email+password and magic-link auth, own session table, workspace on signup (with referral), team invites, app shell + nav, seed, Dockerfile, CI.
- [ ] Phase 2 — AI key onboarding (OpenRouter PKCE, manual keys, AES-256-GCM)
- [ ] Phase 3 — Knowledge ingestion + hybrid retrieval
- [ ] Phase 4 — AI answering + handoff
- [ ] Phase 5 — Realtime inbox + alerts
- [ ] Phase 6 — Embeddable widget
- [ ] Phase 7 — Billing + plan gating
- [ ] Phase 8 — Landing + polish
- [ ] Phase 9 — Security pass + README + ship

## Dev quickstart
`service postgresql start` → `cp .env.example .env` (fill ENCRYPTION_KEY, SESSION_SECRET) → `npm i` → `npx prisma migrate deploy` → `npm run db:seed` → `npm run dev`. Demo login: `demo@bellhop.dev` / `bellhop-demo`.

## Notes for next session
- Placeholder pages to replace: Inbox, Knowledge, AI Key, Billing, Widget (shows snippet only).
- Next dev badge overlaps the sidebar "Log out" button in dev only.

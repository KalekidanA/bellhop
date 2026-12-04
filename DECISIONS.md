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

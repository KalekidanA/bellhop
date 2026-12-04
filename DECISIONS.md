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

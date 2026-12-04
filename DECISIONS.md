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

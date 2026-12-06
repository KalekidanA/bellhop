# Performance + reliability (Phase 18)

## How it is built
- **Database connections.** App queries use `DATABASE_URL` (pooled in production: Neon pooler / PgBouncer transaction mode) with a small per-process pool (`DATABASE_POOL_MAX`, default 10). Each process opens exactly **one** extra direct connection (`DIRECT_DATABASE_URL`) to `LISTEN` for realtime events and fans them out in memory to every SSE stream it serves. Publishing is a `pg_notify` through the pool. Migrations and backups use the direct URL.
- **Worker process.** Crawling, indexing, embeddings, alert/report/weekly emails, SMS, pushes and webhook deliveries run in `dist/worker.mjs` (`npm run worker`, Docker `OSTEL_ROLE=worker`). The web process only answers requests, streams SSE and generates AI replies. The worker runs 4 jobs at once (`WORKER_CONCURRENCY`); at most 2 of those can be crawls (`WORKER_CRAWL_SLOTS`), and crawls run one at a time per workspace (`Job.concurrencyKey`, claimed under an advisory lock). Failed jobs retry 5× with jittered back-off (30 s → 1 h), then go `DEAD`. Every worker writes a heartbeat row every 10 s.
- **Caching.** `/_next/static/*` and `/widget.<hash>.js` are immutable for a year; `/widget.js` (the stable install URL) is 5 minutes at browser and edge; icons a day/a week. Widget config: in-process 60 s cache (purged on widget/brand save) plus 60 s `private` browser cache.
- **SSE.** One shared heartbeat timer per process (not one per stream); each event is serialized to an SSE frame once and the same bytes go to every stream; inbox presence writes are coalesced per member (≤ 1 UPDATE / 20 s).
- **Monitoring.** `/api/health` (DB round trip + worker heartbeat; 200/503), JSON logs with secrets redacted, optional Sentry (`SENTRY_DSN`) for request errors, worker failures, dead jobs and browser errors. Backups: `scripts/backup.sh` (see README → Backups).

## Load test setup (Dec 6, sandbox)
- Production build (`next build --webpack` with `loadtest/fonts-offline.cjs` because Google Fonts is unreachable here), `next start`, separate worker process, local Postgres 16. One web process.
- **Machine: 2 vCPU / 8 GB, shared by the server, the worker, Postgres AND the load generator** — so these are lower bounds; the load generator used ~70% of one core during the heavy runs.
- Fixtures: `npx tsx loadtest/setup.ts 1000 200` (1,000 visitor chats in "Needs human" + 200 agents with sessions in one workspace). Server env `TRUSTED_IP_HEADER=x-loadtest-ip` so each simulated visitor has its own IP for rate limits.
- Tools: k6 v1.4.2 (`loadtest/widget-sse.js`, `dashboard-sse.js`, `config-burst.js`) and `loadtest/run.mjs` (Node; measures per-event latency, RSS and Postgres connections, which k6 can't for SSE).

## Results
| Scenario | Result |
| --- | --- |
| (a) 1,000 widget SSE + 200 inbox SSE, open in waves of 100 | all 1,200 connected in 4.6 s; connect p50/p95 304/520 ms (widget), 266/352 ms (agent); 0 errors |
| (a) same + 10 visitor msgs/s for 40 s (`run.mjs`) | POST p95 **40 ms**; message back on the visitor's stream p95 **20 ms**; fan-out to all 200 agents (79,400 deliveries, 0 lost) p95 **25 ms**, max 46 ms |
| (a) same + 50 msgs/s (≈ 9,200 agent event writes/s) | CPU-bound (server ~80% of a core): POST p95 0.4–1.2 s, fan-out p95 0.3–1.1 s across runs, all deliveries arrived. Before the shared-frame fix: fan-out p95 663 ms / POST 740 ms on a warm server — after it the runs were too noisy (load generator on the same 2 cores) to claim a clear gain. |
| Memory per SSE stream | ~10–17 KB RSS each (+20 MB for 1,200 streams) |
| Postgres connections during (a) | web pool 10, worker pool 5, **1 LISTEN connection** for all 1,200 streams |
| (a) k6 `widget-sse.js`, 1,000 VUs, 40 s, 10 msgs/s | 100% streams opened, POST p95 24 ms, 300 of 301 tagged messages seen on their streams (the last was posted as the stream's 40 s hold ended), 0 failed requests |
| (b) k6 `dashboard-sse.js`, 200 agents, 10 msgs/s | 100% streams opened; 120,000 of 120,000 expected events (300 msgs × 200 agents × conversation + summary) |
| (c) config burst, `run.mjs config` 50 concurrent | **580 req/s**, p50 87 ms, p95 144 ms, 100% 200 (cache hit = 0 DB queries) |
| (c) k6 `config-burst.js`: config ramp to 500/s + 20 msgs/s | config p95 181 ms ✓; message POST p95 **3.6 s ✗** (threshold 500 ms); 95 dropped iterations — one Node process at its CPU limit, messages queue behind config requests |

## Bottlenecks found and fixed
1. A heartbeat `setInterval` per SSE stream → one shared 25 s timer per process.
2. Each event `JSON.stringify`'d and UTF-8 encoded once **per stream** (200× for 200 agents) → serialized once per event (`sseFrame`, WeakMap cache).
3. Inbox presence: one `UPDATE Membership` per stream per heartbeat → coalesced per member (≤ 1 per 20 s).
4. Widget config: ~6 queries per page view on every customer site → in-process 60 s cache (purged on save) + 60 s browser cache.
5. Realtime used two direct connections per process (listener + publisher) → one listener; publishing goes through the pool (works with a transaction pooler).
6. Message path: a redundant `Conversation` lookup per message removed (cached workspace id).
7. Jobs ran one at a time in the web process: a large crawl blocked alert emails and took CPU from chats → separate worker, 4 slots, max 2 crawl slots, one crawl per workspace.

## Limits (one web process ≈ 1 vCPU)
- **SSE connections:** 1,200 held with no measurable cost while idle (~15 KB each); memory allows ~10k+ per GB. The limit is **events written**, not connections: comfortable up to ~2,000 SSE writes/s (p95 < 50 ms), latency rises toward ~1 s near ~9,000 writes/s. Writes = messages/s × (that chat's visitor + agents online in that workspace × 2).
- **Widget config:** ~600 req/s per process from cache; bursts above that slow every other request in the same process (see k6 (c)).
- **Scaling out:** add web replicas — realtime works across replicas (Postgres NOTIFY), each replica adds 1 LISTEN + its pool. Caveats: rate limits and the config cache are per process (config may be ≤ 60 s stale on other replicas after a save).
- **Postgres NOTIFY payloads** are capped at 8 KB; bigger events are sent as references (existing behaviour).

## Not tested here (do before/after launch)
- **AI replies under load:** production builds ignore the fake AI provider, so streamed AI answers (one NOTIFY per delta) were not load-tested in the production build. Real provider latency will dominate.
- A real **Neon pooler / PgBouncer** (only a direct local Postgres here), Railway's network, Cloudflare in front (edge caching of `/widget.js`, SSE through the proxy).
- **Multiple web replicas**, and long **soak** runs: RSS rose from ~650 MB to ~920 MB over several back-to-back 50 msg/s runs, then stayed flat (923 MB) on the next run; watch memory on Railway for the first weeks.
- Sentry ingestion (sentry.io unreachable here; the envelope format is unit-tested only).
- `scripts/backup.sh` was run locally (dump + `pg_restore` into a scratch DB, row counts matched); the S3 upload branch wasn't (no bucket here).

## Re-running
```bash
npx tsx loadtest/setup.ts 1000 200                      # fixtures (add --ai for AI-handled chats on a dev server + fake AI)
TRUSTED_IP_HEADER=x-loadtest-ip npm start & npm run worker &
node loadtest/run.mjs sse --widgets 1000 --agents 200 --rate 10 --duration 40 --pid <server pid>
node loadtest/run.mjs config --concurrency 50 --duration 20
cd loadtest && k6 run -e HOLD=60 widget-sse.js && k6 run dashboard-sse.js && k6 run config-burst.js
npx tsx loadtest/setup.ts --clean
```
Never point it at production with real customers: the fixtures create a workspace, 1,000 chats and 200 users (all removed by `--clean`).

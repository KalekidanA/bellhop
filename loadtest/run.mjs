// Local load test without k6 (Node 22, no deps besides `pg` from the app). Needs loadtest/fixtures.json
// (npx tsx loadtest/setup.ts) and a server started with TRUSTED_IP_HEADER=x-loadtest-ip so every
// simulated visitor gets its own IP for the rate limiter.
//
//   node loadtest/run.mjs sse    --widgets 1000 --agents 200 --rate 5 --duration 60 --pid <server pid>
//   node loadtest/run.mjs config --concurrency 50 --duration 20
//
// Prints a JSON summary (latencies in ms). Base URL: --base (default http://localhost:3000).
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";

const args = Object.fromEntries(
  process.argv.slice(3).reduce((acc, v, i, a) => (v.startsWith("--") ? [...acc, [v.slice(2), a[i + 1]]] : acc), []),
);
const mode = process.argv[2] ?? "sse";
const base = args.base ?? "http://localhost:3000";
const fx = JSON.parse(readFileSync(new URL("./fixtures.json", import.meta.url), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ipFor = (i) => `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;

function pct(values, p) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
}
const stats = (v) => ({ n: v.length, p50: pct(v, 50), p95: pct(v, 95), p99: pct(v, 99), max: pct(v, 100) });

/** Opens an SSE stream and calls onEvent(type, data) per event. Resolves once the response starts. */
async function openSse(url, headers, onEvent, signal) {
  const res = await fetch(url, { headers: { Accept: "text/event-stream", ...headers }, signal });
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new Error(`HTTP ${res.status}`);
  }
  (async () => {
    const decoder = new TextDecoder();
    let buf = "";
    try {
      for await (const chunk of res.body) {
        buf += decoder.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          let type = "message";
          let data = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event: ")) type = line.slice(7);
            else if (line.startsWith("data: ")) data += line.slice(6);
          }
          if (data) onEvent(type, data);
        }
      }
    } catch {}
  })();
}

function rssSampler(pid) {
  const samples = [];
  const read = () => {
    try {
      const kb = Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1]);
      if (kb) samples.push(Math.round(kb / 1024));
    } catch {}
  };
  if (!pid) return { stop: () => null, now: () => null };
  read();
  const t = setInterval(read, 2000);
  return { stop: () => (clearInterval(t), samples), now: () => (read(), samples.at(-1)) };
}

async function pgConnections() {
  const c = new pg.Client({ connectionString: process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL });
  await c.connect();
  const { rows } = await c.query(`SELECT application_name AS app, count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() GROUP BY 1 ORDER BY 2 DESC`);
  await c.end();
  return Object.fromEntries(rows.map((r) => [r.app || "(none)", r.n]));
}

async function sse() {
  const widgets = Math.min(Number(args.widgets ?? 1000), fx.conversations.length);
  const agents = Math.min(Number(args.agents ?? 200), fx.agentTokens.length);
  const rate = Number(args.rate ?? 5);
  const duration = Number(args.duration ?? 60);
  const rss = rssSampler(args.pid);
  const ac = new AbortController();
  const rssIdle = rss.now();

  const pending = new Map(); // tag → { t0, visitor, agentsLeft }
  const visitorLatency = [];
  const agentLatency = [];
  const aiReplyLatency = [];
  const connectMs = { widget: [], agent: [] };
  const errors = {};
  const err = (k) => (errors[k] = (errors[k] ?? 0) + 1);

  const tagOf = (data) => /lt-tag-([0-9a-f-]{36})/.exec(data)?.[1];
  const onVisitorEvent = (i) => (type, data) => {
    if (type !== "message") return;
    const tag = tagOf(data);
    const p = tag && pending.get(tag);
    if (p && p.visitor === i) visitorLatency.push(performance.now() - p.t0);
    // The AI's reply to a tagged visitor message (fake AI answers every question).
    if (!tag && data.includes('"sender":"AI"')) {
      const last = lastSentAt.get(i);
      if (last) {
        aiReplyLatency.push(performance.now() - last);
        lastSentAt.delete(i);
      }
    }
  };
  const lastSentAt = new Map();
  const onAgentEvent = (type, data) => {
    if (type !== "conversation") return;
    const tag = tagOf(data);
    const p = tag && pending.get(tag);
    if (p && data.includes('"type":"message"')) agentLatency.push(performance.now() - p.t0);
  };

  // Connect in waves of 100 (a real page load spreads out; this keeps the test about steady state).
  const open = async (n, fn) => {
    for (let i = 0; i < n; i += 100) await Promise.all(Array.from({ length: Math.min(100, n - i) }, (_, j) => fn(i + j)));
  };
  const t0 = performance.now();
  await open(widgets, async (i) => {
    const c = fx.conversations[i];
    const start = performance.now();
    let ready = false;
    try {
      await openSse(
        `${base}/api/public/widget/${fx.publicKey}/conversations/${c.id}/stream?visitorId=${c.visitorId}`,
        { "x-loadtest-ip": ipFor(i) },
        (type, data) => {
          if (type === "ready" && !ready) {
            ready = true;
            connectMs.widget.push(performance.now() - start);
          }
          onVisitorEvent(i)(type, data);
        },
        ac.signal,
      );
    } catch (e) {
      err(`widget connect: ${e.message}`);
    }
  });
  await open(agents, async (i) => {
    const start = performance.now();
    try {
      await openSse(`${base}/api/inbox/stream`, { cookie: `bh_session=${fx.agentTokens[i]}`, "x-loadtest-ip": ipFor(100_000 + i) }, (type, data) => {
        if (type === "ready") connectMs.agent.push(performance.now() - start);
        onAgentEvent(type, data);
      }, ac.signal);
    } catch (e) {
      err(`agent connect: ${e.message}`);
    }
  });
  const connectSeconds = (performance.now() - t0) / 1000;
  await sleep(2000);
  const rssConnected = rss.now();
  const connectionsDuring = await pgConnections();

  // Steady state: `rate` visitor messages per second for `duration` seconds.
  let sent = 0;
  const postMs = [];
  const end = Date.now() + duration * 1000;
  const posts = [];
  while (Date.now() < end) {
    const i = sent % widgets;
    const c = fx.conversations[i];
    const tag = randomUUID();
    pending.set(tag, { t0: performance.now(), visitor: i });
    lastSentAt.set(i, performance.now());
    const start = performance.now();
    posts.push(
      fetch(`${base}/api/public/widget/${fx.publicKey}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-loadtest-ip": ipFor(i) },
        body: JSON.stringify({ visitorId: c.visitorId, conversationId: c.id, content: `Do you ship to Canada? lt-tag-${tag}` }),
      })
        .then(async (r) => {
          await r.body?.cancel();
          if (r.status !== 201) err(`post ${r.status}`);
          else postMs.push(performance.now() - start);
        })
        .catch((e) => err(`post: ${e.message}`)),
    );
    sent++;
    await sleep(1000 / rate);
  }
  await Promise.all(posts);
  await sleep(5000);
  const rssEnd = rss.now();
  ac.abort();
  rss.stop();

  return {
    mode: "sse",
    widgets,
    agents,
    connected: { widgets: connectMs.widget.length, agents: connectMs.agent.length, seconds: Math.round(connectSeconds * 10) / 10 },
    connectMs: { widget: stats(connectMs.widget), agent: stats(connectMs.agent) },
    messages: { sent, rate, duration },
    postMs: stats(postMs),
    visitorEchoMs: stats(visitorLatency),
    agentFanoutMs: { ...stats(agentLatency), expected: sent * agents },
    aiReplyMs: stats(aiReplyLatency),
    serverRssMb: { idle: rssIdle, connected: rssConnected, end: rssEnd, perStreamKb: rssIdle && rssConnected ? Math.round(((rssConnected - rssIdle) * 1024) / (widgets + agents)) : null },
    pgConnections: connectionsDuring,
    errors,
  };
}

async function config() {
  const concurrency = Number(args.concurrency ?? 50);
  const duration = Number(args.duration ?? 20);
  const lat = [];
  const codes = {};
  const end = Date.now() + duration * 1000;
  let n = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async (_, w) => {
      while (Date.now() < end) {
        const start = performance.now();
        const ip = ipFor(200_000 + w * 1000 + (n++ % 1000));
        try {
          const r = await fetch(`${base}/api/public/widget/${fx.publicKey}/config`, { headers: { "x-loadtest-ip": ip, Origin: "https://customer.example" } });
          await r.body?.cancel();
          codes[r.status] = (codes[r.status] ?? 0) + 1;
          if (r.status === 200) lat.push(performance.now() - start);
        } catch (e) {
          codes[e.message] = (codes[e.message] ?? 0) + 1;
        }
      }
    }),
  );
  return { mode: "config", concurrency, duration, requests: n, rps: Math.round(n / duration), latencyMs: stats(lat), codes };
}

const out = mode === "config" ? await config() : await sse();
console.info(JSON.stringify(out, null, 2));
process.exit(0);

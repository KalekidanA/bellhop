// k6 (b): 200 agents on the inbox stream (dashboard SSE) while visitors post messages.
//   k6 run -e BASE=http://localhost:3000 -e AGENTS=200 -e HOLD=60 loadtest/dashboard-sse.js
import http from "k6/http";
import { check } from "k6";
import { Counter } from "k6/metrics";
import exec from "k6/execution";

const fx = JSON.parse(open("./fixtures.json"));
const BASE = __ENV.BASE || "http://localhost:3000";
const AGENTS = Number(__ENV.AGENTS || 200);
const HOLD = Number(__ENV.HOLD || 60);
const ip = (i) => `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;
const seen = new Counter("agent_events_received");

// Each run tags its messages so replayed history from earlier runs isn't counted.
export function setup() {
  return { run: `run${Date.now()}` };
}

export const options = {
  scenarios: {
    agents: { executor: "per-vu-iterations", vus: AGENTS, iterations: 1, maxDuration: `${HOLD + 60}s`, exec: "agent" },
    visitors: { executor: "constant-arrival-rate", rate: Number(__ENV.RATE || 5), timeUnit: "1s", duration: `${HOLD - 10}s`, startTime: "10s", preAllocatedVUs: 20, exec: "visitor" },
  },
  thresholds: { "checks{kind:agent}": ["rate>0.99"] },
};

export function agent(data) {
  const i = exec.vu.idInTest - 1;
  const res = http.get(`${BASE}/api/inbox/stream`, {
    headers: { Accept: "text/event-stream", Cookie: `bh_session=${fx.agentTokens[i % fx.agentTokens.length]}`, "x-loadtest-ip": ip(100000 + i) },
    timeout: `${HOLD}s`,
    tags: { kind: "agent" },
    responseCallback: http.expectedStatuses(200, 0),
  });
  const body = res.body || "";
  check(res, { "inbox stream opened": () => body.includes("event: ready") }, { kind: "agent" });
  seen.add(body.split(`lt-tag-${data.run}-`).length - 1);
}

export function visitor(data) {
  const i = Math.floor(Math.random() * fx.conversations.length);
  const c = fx.conversations[i];
  const res = http.post(
    `${BASE}/api/public/widget/${fx.publicKey}/messages`,
    JSON.stringify({ visitorId: c.visitorId, conversationId: c.id, content: `k6 agent fan-out lt-tag-${data.run}-${exec.scenario.iterationInTest}` }),
    { headers: { "Content-Type": "application/json", "x-loadtest-ip": ip(i) } },
  );
  check(res, { "message accepted": (r) => r.status === 201 });
}

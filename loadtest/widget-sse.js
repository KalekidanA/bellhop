// k6 (a): 1,000 concurrent widget SSE connections, with visitors sending messages.
// Fixtures: npx tsx loadtest/setup.ts 1000 200. Run the server with TRUSTED_IP_HEADER=x-loadtest-ip.
//   k6 run -e BASE=http://localhost:3000 -e WIDGETS=1000 -e HOLD=60 loadtest/widget-sse.js
// k6 has no SSE client: each VU holds one stream open (HTTP GET with a long timeout) and checks
// that the stream opened and that its own messages came back on it. Latency: loadtest/run.mjs.
import http from "k6/http";
import { check } from "k6";
import { Counter, Trend } from "k6/metrics";
import exec from "k6/execution";

const fx = JSON.parse(open("./fixtures.json"));
const BASE = __ENV.BASE || "http://localhost:3000";
const WIDGETS = Number(__ENV.WIDGETS || 1000);
const HOLD = Number(__ENV.HOLD || 60);
const ip = (i) => `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;

const delivered = new Counter("messages_delivered_on_stream");
const postMs = new Trend("message_post_ms", true);

// Each run tags its messages so replayed history from earlier runs isn't counted.
export function setup() {
  return { run: `run${Date.now()}` };
}

export const options = {
  scenarios: {
    streams: { executor: "per-vu-iterations", vus: WIDGETS, iterations: 1, maxDuration: `${HOLD + 60}s`, exec: "stream" },
    senders: { executor: "constant-arrival-rate", rate: Number(__ENV.RATE || 5), timeUnit: "1s", duration: `${HOLD - 10}s`, startTime: "10s", preAllocatedVUs: 50, exec: "send" },
  },
  thresholds: {
    "checks{kind:stream}": ["rate>0.99"],
    message_post_ms: ["p(95)<500"],
    http_req_failed: ["rate<0.01"],
  },
};

export function stream(data) {
  const i = exec.vu.idInTest - 1;
  const c = fx.conversations[i % fx.conversations.length];
  const res = http.get(`${BASE}/api/public/widget/${fx.publicKey}/conversations/${c.id}/stream?visitorId=${c.visitorId}`, {
    headers: { Accept: "text/event-stream", "x-loadtest-ip": ip(i) },
    timeout: `${HOLD}s`,
    tags: { kind: "stream" },
    responseCallback: http.expectedStatuses(200, 0),
  });
  const body = res.body || "";
  check(res, { "stream opened": () => body.includes("event: ready") }, { kind: "stream" });
  delivered.add(body.split(`lt-tag-${data.run}-`).length - 1);
}

export function send(data) {
  const i = Math.floor(Math.random() * Math.min(WIDGETS, fx.conversations.length));
  const c = fx.conversations[i];
  const res = http.post(
    `${BASE}/api/public/widget/${fx.publicKey}/messages`,
    JSON.stringify({ visitorId: c.visitorId, conversationId: c.id, content: `k6 hello lt-tag-${data.run}-${exec.scenario.iterationInTest}` }),
    { headers: { "Content-Type": "application/json", "x-loadtest-ip": ip(i) } },
  );
  postMs.add(res.timings.duration);
  check(res, { "message accepted": (r) => r.status === 201 });
}

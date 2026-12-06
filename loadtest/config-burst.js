// k6 (c): bursts on the public widget config endpoint and the message API.
//   k6 run -e BASE=http://localhost:3000 loadtest/config-burst.js
import http from "k6/http";
import { check } from "k6";
import exec from "k6/execution";

const fx = JSON.parse(open("./fixtures.json"));
const BASE = __ENV.BASE || "http://localhost:3000";
const ip = (i) => `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;

export const options = {
  scenarios: {
    config: {
      executor: "ramping-arrival-rate",
      startRate: 50,
      timeUnit: "1s",
      preAllocatedVUs: 200,
      stages: [
        { target: 500, duration: "20s" },
        { target: 500, duration: "20s" },
        { target: 0, duration: "5s" },
      ],
      exec: "config",
    },
    messages: { executor: "constant-arrival-rate", rate: 20, timeUnit: "1s", duration: "40s", preAllocatedVUs: 50, exec: "message" },
  },
  thresholds: {
    "http_req_duration{name:config}": ["p(95)<200"],
    "http_req_duration{name:message}": ["p(95)<500"],
    "checks": ["rate>0.99"],
  },
};

export function config() {
  const res = http.get(`${BASE}/api/public/widget/${fx.publicKey}/config`, {
    headers: { Origin: "https://customer.example", "x-loadtest-ip": ip(exec.scenario.iterationInTest % 60000) },
    tags: { name: "config" },
  });
  check(res, { "config 200": (r) => r.status === 200 });
}

export function message() {
  const i = exec.scenario.iterationInTest % fx.conversations.length;
  const c = fx.conversations[i];
  const res = http.post(
    `${BASE}/api/public/widget/${fx.publicKey}/messages`,
    JSON.stringify({ visitorId: c.visitorId, conversationId: c.id, content: `burst lt-tag-${exec.scenario.iterationInTest}` }),
    { headers: { "Content-Type": "application/json", "x-loadtest-ip": ip(70000 + i) }, tags: { name: "message" } },
  );
  check(res, { "message 201": (r) => r.status === 201 });
}

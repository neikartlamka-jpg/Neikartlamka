// Load test for NEIKart (phase4plan.md section 2.4): a browse mix of home, category, search and the catalog API.
// Runs with the k6 docker image, no install needed:
//
//   docker run --rm -i -e BASE=https://neikart.in -e API=https://api.neikart.in -e VUS=150 -e DURATION=15m \
//     grafana/k6:1.5.0 run - < e2e/load/browse.js
//
// Defaults are a gentle 10-user, 1-minute baseline. The full run (150 users, 15 min, plus 300 users for 2 min as a
// spike) belongs in the pre-launch window, with Cloudflare told first so it doesn't block the test as an attack.
import http from "k6/http";
import { check, sleep } from "k6";

const BASE = __ENV.BASE || "https://neikart.in";
const API = __ENV.API || "https://api.neikart.in";

export const options = {
  vus: Number(__ENV.VUS || 10),
  duration: __ENV.DURATION || "1m",
  thresholds: {
    // Section 2.4 targets.
    "http_req_duration{kind:api}": ["p(95)<500"],
    "http_req_waiting{kind:page}": ["p(95)<800"],
    http_req_failed: ["rate<0.005"],
  },
};

const CATEGORIES = ["grocery", "local", "fashion", "electronics", "home", "beauty"];
const QUERIES = ["rice", "tea", "puan", "shoes", "honey"];
const rpc = (path, body = {}) =>
  http.post(`${API}/rpc/${path}`, JSON.stringify({ json: body }), {
    headers: { "content-type": "application/json" },
    tags: { kind: "api" },
  });

export default function () {
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  check(http.get(`${BASE}/`, { tags: { kind: "page" } }), { "home 200": (r) => r.status === 200 });
  sleep(1 + Math.random() * 2);
  check(http.get(`${BASE}/c/${pick(CATEGORIES)}`, { tags: { kind: "page" } }), { "category 200": (r) => r.status === 200 });
  sleep(1 + Math.random() * 2);
  check(http.get(`${BASE}/search?q=${pick(QUERIES)}`, { tags: { kind: "page" } }), { "search 200": (r) => r.status === 200 });
  check(rpc("catalog/categories"), { "categories api 200": (r) => r.status === 200 });
  sleep(1 + Math.random() * 3);
}

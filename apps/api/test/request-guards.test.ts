import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { BODY_LIMITS } from "../src/lib/request-guards";
import { newCustomer, ORIGIN } from "./helpers";

// phase3plan.md section 5: CSRF (Origin / Sec-Fetch-Site on writes), CORS allow-list, body size limits.

const post = (path: string, headers: Record<string, string>, body = JSON.stringify({ json: {} })) =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

describe("writes from other websites are refused", () => {
  it("refuses a write whose Origin isn't one of our websites, including the opaque 'null' origin", async () => {
    const c = await newCustomer();
    for (const origin of ["https://evil.example", "null", "http://localhost:3000.evil.example"]) {
      const r = await post("/rpc/account/updateSettings", { origin, authorization: `Bearer ${c.token}` }, JSON.stringify({ json: { name: "Hacked" } }));
      expect(r.status, origin).toBe(403);
    }
    const r = await post("/api/auth/sign-out", { origin: "https://evil.example" }, "{}");
    expect(r.status).toBe(403);
  });

  it("refuses a write the browser marks as cross-site even without an Origin", async () => {
    const r = await post("/rpc/account/updateSettings", { "sec-fetch-site": "cross-site" });
    expect(r.status).toBe(403);
  });

  it("lets our websites, same-site requests and the phone apps (no Origin) through", async () => {
    const c = await newCustomer();
    const body = JSON.stringify({ json: { name: "Same Site" } });
    expect((await post("/rpc/account/updateSettings", { origin: ORIGIN, authorization: `Bearer ${c.token}` }, body)).status).toBe(200);
    expect((await post("/rpc/account/updateSettings", { "sec-fetch-site": "same-site", authorization: `Bearer ${c.token}` }, body)).status).toBe(200);
    expect((await post("/rpc/account/updateSettings", { authorization: `Bearer ${c.token}` }, body)).status).toBe(200);
  });

  it("reads are not affected, and CORS never echoes a stranger's origin", async () => {
    const r = await app.request("/up", { headers: { origin: "https://evil.example" } });
    expect(r.status).toBe(200);
    const pre = await app.request("/rpc/account/updateSettings", {
      method: "OPTIONS",
      headers: { origin: "https://evil.example", "access-control-request-method": "POST" },
    });
    expect(pre.headers.get("access-control-allow-origin")).toBeNull();
    const ours = await app.request("/rpc/account/updateSettings", {
      method: "OPTIONS",
      headers: { origin: ORIGIN, "access-control-request-method": "POST" },
    });
    expect(ours.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("webhooks (no browser involved) are not subject to the Origin rule", async () => {
    const r = await post("/webhooks/cashfree", { origin: "https://evil.example" }, "{}");
    expect(r.status).not.toBe(403);
  });
});

describe("request size limits", () => {
  it("refuses an oversized JSON call with 413, also when it streams in without a declared size", async () => {
    const big = JSON.stringify({ json: { name: "x".repeat(BODY_LIMITS.json + 10) } });
    const declared = await post("/rpc/account/updateSettings", { origin: ORIGIN }, big);
    expect(declared.status).toBe(413);
    const bytes = new TextEncoder().encode(big);
    const stream = new ReadableStream({
      start(ctrl) {
        for (let i = 0; i < bytes.length; i += 64 * 1024) ctrl.enqueue(bytes.slice(i, i + 64 * 1024));
        ctrl.close();
      },
    });
    const chunked = await app.request("/rpc/account/updateSettings", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(chunked.status).toBe(413);
  });

  it("refuses an oversized upload and webhook", async () => {
    const up = await app.request("/upload/image", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/octet-stream" },
      body: new Uint8Array(BODY_LIMITS.upload + 1),
    });
    expect(up.status).toBe(413);
    const hook = await post("/webhooks/cashfree", {}, "x".repeat(BODY_LIMITS.webhook + 1));
    expect(hook.status).toBe(413);
  });
});

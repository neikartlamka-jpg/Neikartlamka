import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { challengeOf, issueHandoff, useMemoryStoresForTests } from "../src/modules/account/mobile-auth";
import { newPhone, ok, signIn } from "./helpers";

let ipSeq = 0;
const exchange = (body: unknown, ip = `10.91.0.${++ipSeq}`) =>
  app.request("/auth/mobile/exchange", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });

const verifierPair = () => {
  const verifier = randomBytes(32).toString("hex");
  return { verifier, challenge: challengeOf(verifier) };
};

describe("phone app Google sign-in handoff", () => {
  beforeEach(() => useMemoryStoresForTests());
  afterEach(() => vi.useRealTimers());

  it("hands the session to the holder of the verifier, once", async () => {
    const token = await signIn(newPhone());
    const { verifier, challenge } = verifierPair();
    const code = await issueHandoff(token, challenge, "customer");

    const r = await exchange({ code, verifier });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { token: string };
    expect(body.token).toBe(token);
    const me = await ok<{ id: string } | null>("account.me", {}, body.token);
    expect(me?.id).toBeTruthy();

    // Single use.
    expect((await exchange({ code, verifier })).status).toBe(400);
  });

  it("refuses a wrong verifier and burns the code", async () => {
    const token = await signIn(newPhone());
    const { verifier, challenge } = verifierPair();
    const code = await issueHandoff(token, challenge, "seller");

    const wrong = await exchange({ code, verifier: randomBytes(32).toString("hex") });
    expect(wrong.status).toBe(400);
    expect(JSON.stringify(await wrong.json())).not.toContain(token);
    // A guess can't be followed by the right verifier: the code is gone.
    expect((await exchange({ code, verifier })).status).toBe(400);
  });

  it("expires codes after 2 minutes", async () => {
    const token = await signIn(newPhone());
    const { verifier, challenge } = verifierPair();
    vi.useFakeTimers({ toFake: ["Date"] });
    const code = await issueHandoff(token, challenge, "customer");
    vi.setSystemTime(Date.now() + 2 * 60_000 + 1);
    expect((await exchange({ code, verifier })).status).toBe(400);
  });

  it("rate-limits exchange attempts per address", async () => {
    const ip = "10.92.0.1";
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await exchange({ code: "x".repeat(43), verifier: "y".repeat(43) }, ip)).status);
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it("only returns to the two app schemes", async () => {
    const { challenge } = verifierPair();
    expect((await app.request(`/auth/mobile/google?app=evil&challenge=${challenge}`)).status).toBe(400);
    expect((await app.request(`/auth/mobile/done?app=customer&challenge=short`)).status).toBe(400);
    // No session in this "browser": back to the app with an error, never a token.
    const done = await app.request(`/auth/mobile/done?app=seller&challenge=${challenge}`);
    expect(done.status).toBe(302);
    expect(done.headers.get("location")).toBe("toumunseller://auth?error=google");
    // Google isn't configured in tests: the start route says so to the app.
    const start = await app.request(`/auth/mobile/google?app=customer&challenge=${challenge}`);
    expect(start.headers.get("location")).toBe("toumun://auth?error=unavailable");
  });

  it("email links from the apps land on a page that offers the app and the website", async () => {
    const r = await app.request("/auth/mobile/open?app=seller&to=reset&token=abcDEF123456");
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain("toumunseller://reset-password?token=abcDEF123456");
    expect(html).toContain("/reset-password?token=abcDEF123456");
    const bad = await app.request("/auth/mobile/open?app=seller&to=reset&token=%22%3E%3Cscript%3E");
    expect(await bad.text()).not.toContain("<script>");
  });
});

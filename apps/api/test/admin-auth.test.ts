import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "better-auth/crypto";
import { devEmailOutbox } from "@toumun/auth/server";
import { app } from "../src/app";
import { db } from "../src/db";
import { valkeyFailureStore } from "../src/lib/failure-store";
import { Valkey } from "../src/lib/valkey";
import { resetAdminSignInLimits, syncAdminFromEnv, useAdminSignInStore } from "../src/modules/admin/password-sign-in";
import { q } from "./helpers";

const ADMIN_EMAIL = "owner@neikart.test";
const PASSWORD = "correct-horse-battery-staple";
const CUSTOMER_EMAIL = "shopper@neikart.test";
const INCORRECT = "Email or password is incorrect.";

/** The dev Valkey (docker-compose). The lockout tests run against it when it is up, else against the in-memory fallback. */
const VALKEY_URL = process.env.VALKEY_URL || "redis://127.0.0.1:6380";
const LIMITS = { windowMs: 15 * 60_000, max: 5 };
async function valkeyUp(): Promise<boolean> {
  const c = new Valkey(VALKEY_URL, 500);
  try {
    return (await c.command("PING")) === "PONG";
  } catch {
    return false;
  } finally {
    c.close();
  }
}

let ipSeq = 0;
function signIn(email: string, password: string, ip = `10.77.0.${++ipSeq}`) {
  return app.request("/admin/auth/sign-in", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3002",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify({ email, password }),
  });
}

describe("admin email + password sign-in", () => {
  beforeAll(async () => {
    if (await valkeyUp()) useAdminSignInStore(valkeyFailureStore(new Valkey(VALKEY_URL), `tb:test:${process.pid}:admin-signin:`, LIMITS));
    const hash = await hashPassword(PASSWORD);
    await syncAdminFromEnv(db, ADMIN_EMAIL, hash);
    // A non-admin account that also has a password: must be refused like a wrong password.
    const [u] = await q<{ id: string }>(
      `insert into users (name, email, role) values ('Shopper', $1, 'customer') returning id`,
      [CUSTOMER_EMAIL],
    );
    await q(
      `insert into auth_accounts (account_id, provider_id, user_id, password) values ($1::text, 'credential', $2::uuid, $3)`,
      [u!.id, u!.id, hash],
    );
  });
  beforeEach(() => resetAdminSignInLimits());

  it("creates the admin account from env, once, with the admin role", async () => {
    await syncAdminFromEnv(db, ADMIN_EMAIL.toUpperCase(), await hashPassword(PASSWORD));
    const rows = await q<{ role: string }>(`select role from users where lower(email) = $1`, [
      ADMIN_EMAIL,
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.role).toContain("admin");
  });

  it("signs in with the right password; the session only opens admin procedures after the second step", async () => {
    const r = await signIn(ADMIN_EMAIL, PASSWORD);
    expect(r.status).toBe(200);
    // First sign-in: the owner sets up an authenticator app before anything else (admin-mfa.test.ts covers it).
    expect(await r.clone().json()).toEqual({ ok: true, next: "setup" });
    const cookies = r.headers.getSetCookie();
    const session = cookies.find((c) => c.startsWith("tb.session_token="));
    expect(session).toBeDefined();
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
    const cookie = cookies.map((c) => c.split(";")[0]).join("; ");
    const me = await app.request("/rpc/admin/overview", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3002", cookie },
      body: JSON.stringify({ json: {} }),
    });
    expect(me.status).toBe(401);
    // Once the session has passed the second step it opens admin procedures.
    const token = decodeURIComponent(session!.split(";")[0]!.split("=")[1]!).split(".")[0]!;
    await q(`update sessions set mfa_at = now() where token = $1`, [token]);
    const after = await app.request("/rpc/admin/overview", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3002", cookie },
      body: JSON.stringify({ json: {} }),
    });
    expect(after.status).toBe(200);
    const [log] = await q<{ action: string }>(
      `select action from audit_logs where action = 'admin.sign_in_password' order by created_at desc limit 1`,
    );
    expect(log?.action).toBe("admin.sign_in_password");
  });

  it("gives the same answer for a wrong password, an unknown email and a non-admin account", async () => {
    for (const [email, password] of [
      [ADMIN_EMAIL, "not-the-password-at-all"],
      ["nobody@neikart.test", PASSWORD],
      [CUSTOMER_EMAIL, PASSWORD],
    ] as const) {
      const r = await signIn(email, password);
      expect(r.status, email).toBe(401);
      expect(await r.json()).toEqual({ message: INCORRECT });
      expect(r.headers.getSetCookie()).toEqual([]);
    }
  });

  it("locks an email out after 5 failed tries, even with the right password from a new address", async () => {
    for (let i = 0; i < 5; i++)
      expect((await signIn(ADMIN_EMAIL, `wrong-password-${i}`)).status).toBe(401);
    const locked = await signIn(ADMIN_EMAIL, PASSWORD);
    expect(locked.status).toBe(429);
    expect(locked.headers.get("retry-after")).toBeTruthy();
    await resetAdminSignInLimits();
    expect((await signIn(ADMIN_EMAIL, PASSWORD)).status).toBe(200);
  });

  it("locks an address out after 5 failed tries across emails", async () => {
    const ip = "10.78.1.1";
    for (let i = 0; i < 5; i++) await signIn(`guess${i}@neikart.test`, "whatever-password", ip);
    expect((await signIn(ADMIN_EMAIL, PASSWORD, ip)).status).toBe(429);
  });

  it("refuses the admin account on the public email routes, even with the right password", async () => {
    const post = (path: string, body: unknown) =>
      app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3002", "x-forwarded-for": `10.79.0.${++ipSeq}` },
        body: JSON.stringify(body),
      });
    const publicSignIn = await post("/api/auth/sign-in/email", { email: ADMIN_EMAIL, password: PASSWORD });
    expect(publicSignIn.status).toBe(401);
    expect(publicSignIn.headers.getSetCookie()).toEqual([]);
    // Signing up again with the admin email gets the generic answer and changes nothing.
    const signUp = await post("/api/auth/sign-up/email", { email: ADMIN_EMAIL, password: "another-password-123", name: "Mallory", acceptTerms: true });
    expect(signUp.status).toBe(200);
    expect(signUp.headers.getSetCookie()).toEqual([]);
    const [row] = await q<{ name: string }>(`select name from users where lower(email) = $1`, [ADMIN_EMAIL]);
    expect(row!.name).toBe("NEIKart admin");
    // A reset request for the admin answers like any other address, and sends nothing.
    const reset = await post("/api/auth/request-password-reset", { email: ADMIN_EMAIL, redirectTo: "http://localhost:3000/reset-password" });
    expect(reset.status).toBe(200);
    expect(devEmailOutbox.has(ADMIN_EMAIL)).toBe(false);
    // The admin panel's own sign-in still works.
    expect((await signIn(ADMIN_EMAIL, PASSWORD)).status).toBe(200);
  });
});

describe("admin sign-in lockout counters in Valkey", () => {
  it("are shared between API processes and expire with the window", async (ctx) => {
    if (!(await valkeyUp())) return ctx.skip();
    const prefix = `tb:test:${process.pid}:shared:`;
    // Two clients = two API processes.
    const a = valkeyFailureStore(new Valkey(VALKEY_URL), prefix, LIMITS);
    const b = valkeyFailureStore(new Valkey(VALKEY_URL), prefix, LIMITS);
    await a.reset();
    const now = Date.now();
    for (let i = 0; i < 3; i++) await a.fail(["email:x@neikart.test"], now + i);
    for (let i = 3; i < 5; i++) await b.fail(["email:x@neikart.test"], now + i);
    const wait = await a.lockedFor(["email:x@neikart.test"], now + 10);
    expect(wait).toBeGreaterThan(LIMITS.windowMs - 1000);
    expect(wait).toBeLessThanOrEqual(LIMITS.windowMs);
    // After the window the oldest tries no longer count.
    expect(await b.lockedFor(["email:x@neikart.test"], now + LIMITS.windowMs + 5)).toBe(0);
    await b.clear("email:x@neikart.test");
    expect(await a.lockedFor(["email:x@neikart.test"], now + 10)).toBe(0);
    await a.reset();
  });

  it("falls back to counting in memory when Valkey can't be reached", async () => {
    const dead = valkeyFailureStore(new Valkey("redis://127.0.0.1:1", 200), "tb:test:dead:", LIMITS);
    for (let i = 0; i < 5; i++) await dead.fail(["ip:10.0.0.9"]);
    expect(await dead.lockedFor(["ip:10.0.0.9"])).toBeGreaterThan(0);
  });
});

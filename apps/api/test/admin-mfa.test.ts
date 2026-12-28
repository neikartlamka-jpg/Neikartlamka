import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "better-auth/crypto";
import { app } from "../src/app";
import { db } from "../src/db";
import { totpCode } from "../src/lib/totp";
import { provisionOwnerTotp } from "../src/modules/admin/mfa";
import { resetAdminSignInLimits } from "../src/modules/admin/password-sign-in";
import { newPhone, q, signInWithoutMfa } from "./helpers";

/** The admin second step (phase2plan.md exit criteria): password, then an authenticator code; first sign-in sets it up. */

const ORIGIN = "http://localhost:3002";
const PASSWORD = "staff-password-for-tests-1";
let ipSeq = 0;

/** A tiny cookie jar: keeps the latest value of each cookie the API sets. */
class Jar {
  private map = new Map<string, string>();
  take(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const eq = pair!.indexOf("=");
      const name = pair!.slice(0, eq);
      const value = pair!.slice(eq + 1);
      if (/max-age=0/i.test(c) || value === "") this.map.delete(name);
      else this.map.set(name, value);
    }
    return res;
  }
  has = (name: string) => [...this.map.keys()].some((k) => k.endsWith(name));
  get header() {
    return [...this.map].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

const ip = () => `10.91.${Math.floor(ipSeq / 200)}.${(ipSeq++ % 200) + 1}`;

function post(jar: Jar, path: string, body: unknown, from = ip()) {
  return app
    .request(path, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": from, cookie: jar.header },
      body: JSON.stringify(body),
    })
    .then((r) => jar.take(r));
}

const rpcCookie = (jar: Jar, path: string, input: unknown = {}) =>
  app.request(`/rpc/${path.replace(/\./g, "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, cookie: jar.header },
    body: JSON.stringify({ json: input }),
  });

async function newStaff(role = "support") {
  const email = `mfa-${Date.now().toString(36)}-${ipSeq++}@neikart.test`;
  const [u] = await q<{ id: string }>(
    `insert into users (name, email, email_verified, role) values ('MFA test', $1, true, $2) returning id`,
    [email, role],
  );
  await q(`insert into auth_accounts (account_id, provider_id, user_id, password) values ($1::text, 'credential', $1::uuid, $2)`, [
    u!.id,
    await hashPassword(PASSWORD),
  ]);
  return { id: u!.id, email };
}

/** Signs a staff member in up to a verified session, setting up the authenticator on the way. Returns the secret. */
async function enrol(email: string) {
  const jar = new Jar();
  const r = await post(jar, "/admin/auth/sign-in", { email, password: PASSWORD });
  expect(await r.json()).toEqual({ ok: true, next: "setup" });
  const setup = await post(jar, "/admin/auth/mfa/setup", { password: PASSWORD });
  expect(setup.status).toBe(200);
  const s = (await setup.json()) as { totpURI: string; secret: string; backupCodes: string[] };
  const confirm = await post(jar, "/admin/auth/mfa/confirm", { code: totpCode(s.secret) });
  expect(confirm.status, await confirm.clone().text()).toBe(200);
  return { jar, ...s };
}

describe("admin sign-in second step", () => {
  beforeAll(() => resetAdminSignInLimits());
  beforeEach(() => resetAdminSignInLimits());

  it("a first sign-in only opens the authenticator set-up; the admin panel stays closed until it's done", async () => {
    const s = await newStaff();
    const jar = new Jar();
    const r = await post(jar, "/admin/auth/sign-in", { email: s.email, password: PASSWORD });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, next: "setup" });
    expect(jar.has("session_token")).toBe(true);
    const me = await rpcCookie(jar, "admin.me");
    expect(me.status).toBe(401);
    expect(((await me.json()) as { json: { data: { mfa: string } } }).json.data.mfa).toBe("setup");

    // Wrong password at set-up is refused and nothing is stored.
    expect((await post(jar, "/admin/auth/mfa/setup", { password: "wrong-password" })).status).toBe(400);
    const setup = await post(jar, "/admin/auth/mfa/setup", { password: PASSWORD });
    expect(setup.status).toBe(200);
    const body = (await setup.json()) as { totpURI: string; secret: string; backupCodes: string[] };
    expect(body.totpURI).toMatch(/^otpauth:\/\/totp\//);
    expect(body.secret).toMatch(/^[A-Z2-7]+$/);
    expect(body.backupCodes).toHaveLength(10);
    // The stored secret and codes are encrypted, never the plain values.
    const [row] = await q<{ secret: string; backup_codes: string; verified: boolean }>(
      `select secret, backup_codes, verified from two_factors where user_id = $1`,
      [s.id],
    );
    expect(row!.verified).toBe(false);
    expect(row!.secret).not.toContain(body.secret);
    expect(row!.backup_codes).not.toContain(body.backupCodes[0]);

    // A wrong first code keeps it off.
    const wrong = totpCode(body.secret) === "000000" ? "111111" : "000000";
    expect((await post(jar, "/admin/auth/mfa/confirm", { code: wrong })).status).toBe(400);
    expect((await rpcCookie(jar, "admin.me")).status).toBe(401);

    const ok = await post(jar, "/admin/auth/mfa/confirm", { code: totpCode(body.secret) });
    expect(ok.status).toBe(200);
    expect((await rpcCookie(jar, "admin.me")).status).toBe(200);
    const [u] = await q<{ two_factor_enabled: boolean }>(`select two_factor_enabled from users where id = $1`, [s.id]);
    expect(u!.two_factor_enabled).toBe(true);
    const [log] = await q<{ n: number }>(
      `select count(*)::int as n from audit_logs where action = 'staff.mfa_enabled' and entity_id = $1`,
      [s.id],
    );
    expect(log!.n).toBe(1);
    // Set up once: a second set-up is refused.
    expect((await post(jar, "/admin/auth/mfa/setup", { password: PASSWORD })).status).toBe(409);
  });

  it("after set-up the password alone makes no session; the code finishes the sign-in (12 h at most)", async () => {
    const s = await newStaff("finance");
    const { secret } = await enrol(s.email);
    const jar = new Jar();
    const r = await post(jar, "/admin/auth/sign-in", { email: s.email, password: PASSWORD });
    expect(await r.json()).toEqual({ ok: true, next: "code" });
    expect(jar.has("session_token")).toBe(false);
    expect(jar.has("two_factor")).toBe(true);
    expect((await rpcCookie(jar, "admin.me")).status).toBe(401);

    const bad = await post(jar, "/admin/auth/mfa/verify", { code: totpCode(secret) === "123456" ? "654321" : "123456" });
    expect(bad.status).toBe(401);
    expect(((await bad.json()) as { message: string }).message).toMatch(/didn't work/);
    // Malformed codes never reach the check.
    expect((await post(jar, "/admin/auth/mfa/verify", { code: "12ab" })).status).toBe(400);

    const ok = await post(jar, "/admin/auth/mfa/verify", { code: totpCode(secret), method: "totp" });
    expect(ok.status, await ok.clone().text()).toBe(200);
    expect(jar.has("session_token")).toBe(true);
    expect((await rpcCookie(jar, "admin.me")).status).toBe(200);
    const [sess] = await q<{ hours: number; mfa: boolean }>(
      `select extract(epoch from expires_at - created_at) / 3600 as hours, mfa_at is not null as mfa
       from sessions where user_id = $1 order by created_at desc limit 1`,
      [s.id],
    );
    expect(sess!.mfa).toBe(true);
    expect(Number(sess!.hours)).toBeLessThanOrEqual(12.01);
    const [log] = await q<{ after: { secondStep: string } }>(
      `select after from audit_logs where action = 'admin.sign_in' and entity_id = $1 order by seq desc limit 1`,
      [s.id],
    );
    expect(log!.after.secondStep).toBe("authenticator app");
    // The two_factor cookie is single use: replaying it can't make a second session.
    expect(jar.has("two_factor")).toBe(false);
  });

  it("a backup code signs in once and can't be used again", async () => {
    const s = await newStaff();
    const { backupCodes } = await enrol(s.email);
    const first = new Jar();
    await post(first, "/admin/auth/sign-in", { email: s.email, password: PASSWORD });
    const ok = await post(first, "/admin/auth/mfa/verify", { code: backupCodes[0], method: "backup" });
    expect(ok.status, await ok.clone().text()).toBe(200);
    expect((await rpcCookie(first, "admin.me")).status).toBe(200);
    const again = new Jar();
    await post(again, "/admin/auth/sign-in", { email: s.email, password: PASSWORD });
    expect((await post(again, "/admin/auth/mfa/verify", { code: backupCodes[0], method: "backup" })).status).toBe(401);
  });

  it("a verify without the password step is refused", async () => {
    const jar = new Jar();
    const r = await post(jar, "/admin/auth/mfa/verify", { code: "123456" });
    expect(r.status).toBe(401);
    expect(((await r.json()) as { restart?: boolean }).restart).toBe(true);
  });

  it("a staff member's phone-code session (shop site) never opens the admin panel", async () => {
    const phone = newPhone();
    const token = await signInWithoutMfa(phone);
    await q(`update users set role = 'admin' where phone_number = $1`, [phone]);
    const res = await app.request("/rpc/admin/me", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, authorization: `Bearer ${token}` },
      body: JSON.stringify({ json: {} }),
    });
    expect(res.status).toBe(401);
    expect(((await res.json()) as { json: { data: { mfa: string } } }).json.data.mfa).toBe("setup");
    await q(`update users set two_factor_enabled = true where phone_number = $1`, [phone]);
    const res2 = await app.request("/rpc/admin/me", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, authorization: `Bearer ${token}` },
      body: JSON.stringify({ json: {} }),
    });
    expect(((await res2.json()) as { json: { data: { mfa: string } } }).json.data.mfa).toBe("verify");
  });

  it("Better Auth's own two-factor routes are closed to the public", async () => {
    for (const path of ["/api/auth/two-factor/enable", "/api/auth/two-factor/verify-totp", "/api/auth/two-factor/disable"]) {
      const r = await post(new Jar(), path, { password: "x", code: "123456" });
      expect(r.status, path).toBe(404);
    }
  });

  it("the development secret provisions a working authenticator (what e2e and crawlers use)", async () => {
    const s = await newStaff("catalog");
    const secret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
    await provisionOwnerTotp(db, s.id, secret);
    const jar = new Jar();
    expect(await (await post(jar, "/admin/auth/sign-in", { email: s.email, password: PASSWORD })).json()).toEqual({
      ok: true,
      next: "code",
    });
    expect((await post(jar, "/admin/auth/mfa/verify", { code: totpCode(secret) })).status).toBe(200);
    expect((await rpcCookie(jar, "admin.me")).status).toBe(200);
  });

  it("wrong codes count towards the sign-in lockout", async () => {
    const s = await newStaff();
    const { secret } = await enrol(s.email);
    const from = "10.92.0.1";
    const wrong = totpCode(secret) === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      const jar = new Jar();
      await post(jar, "/admin/auth/sign-in", { email: s.email, password: PASSWORD }, from);
      await post(jar, "/admin/auth/mfa/verify", { code: wrong }, from);
    }
    const jar = new Jar();
    const locked = await post(jar, "/admin/auth/sign-in", { email: s.email, password: PASSWORD }, from);
    expect(locked.status).toBe(429);
  });

  it("wrong codes lock the account itself, not only the address (a new address for every guess doesn't help)", async () => {
    const s = await newStaff();
    const { secret } = await enrol(s.email);
    const wrong = totpCode(secret) === "000000" ? "111111" : "000000";
    // One password step, then guesses from a different address each time (the forwarded header is the client's to set).
    const jar = new Jar();
    await post(jar, "/admin/auth/sign-in", { email: s.email, password: PASSWORD });
    for (let i = 0; i < 5; i++) await post(jar, "/admin/auth/mfa/verify", { code: wrong }, `10.93.${i}.1`);
    // Even the right code from yet another address is refused while the account is locked.
    const r = await post(jar, "/admin/auth/mfa/verify", { code: totpCode(secret) }, "10.93.99.1");
    expect(r.status).toBe(429);
    expect((await rpcCookie(jar, "admin.me")).status).toBe(401);
  });
});

describe("confirm it's you (step-up for staff, phase3plan.md section 3)", () => {
  beforeEach(() => resetAdminSignInLimits());

  it("asks for a fresh code when the second step is over 5 minutes old, and lets the action through after it", async () => {
    const s = await newStaff("admin");
    const { jar, secret } = await enrol(s.email);
    const decide = () =>
      rpcCookie(jar, "admin.approvals.decide", { id: "01900000-0000-7000-8000-000000000000", decision: "reject", note: "Not needed" });
    const reconfirmAsked = async (r: Response) =>
      r.status === 403 && ((await r.json()) as { json: { data?: { reconfirm?: boolean } } }).json.data?.reconfirm === true;

    // Just signed in: the gate is open (the made-up approval is simply not found).
    expect(await reconfirmAsked(await decide())).toBe(false);

    // Ten minutes later the gate asks again.
    await q(`update sessions set mfa_at = now() - interval '10 minutes' where user_id = $1`, [s.id]);
    expect(await reconfirmAsked(await decide())).toBe(true);

    const wrong = totpCode(secret) === "000000" ? "111111" : "000000";
    expect((await post(jar, "/admin/auth/reconfirm", { code: wrong })).status).toBe(401);
    expect((await post(jar, "/admin/auth/reconfirm", { code: "12" })).status).toBe(400);
    const ok = await post(jar, "/admin/auth/reconfirm", { code: totpCode(secret) });
    expect(ok.status, await ok.clone().text()).toBe(200);
    expect(await reconfirmAsked(await decide())).toBe(false);
    expect(await q(`select 1 from audit_logs where action = 'admin.reconfirm' and actor_id = $1`, [s.id])).toHaveLength(1);
  });

  it("needs a signed-in, verified staff session", async () => {
    const r = await post(new Jar(), "/admin/auth/reconfirm", { code: "123456" });
    expect(r.status).toBe(401);
  });
});


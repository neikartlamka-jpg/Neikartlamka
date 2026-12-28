import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "better-auth/crypto";
import { app } from "../src/app";
import { totpCode } from "../src/lib/totp";
import { resetAdminSignInLimits } from "../src/modules/admin/password-sign-in";
import { ok, q, signIn } from "./helpers";
import { SoftAuthenticator } from "./soft-authenticator";

/**
 * Staff passkeys (phase2plan.md week 9: "Admin login requires a passkey or authenticator app"): added on the Security
 * page after the password and a current code, then usable as the second step after the password, never instead of
 * it. Uses a software authenticator (test/soft-authenticator.ts).
 */

const ADMIN = "http://localhost:3002";
const PASSWORD = "staff-password-for-passkeys-1";
const OWNER_PHONE = "+919800000300";
let ipSeq = 0;
const ip = () => `10.97.${Math.floor(ipSeq / 200)}.${(ipSeq++ % 200) + 1}`;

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

function post(jar: Jar, path: string, body: unknown = {}, opts: { from?: string; origin?: string } = {}) {
  return app
    .request(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: opts.origin ?? ADMIN,
        "x-forwarded-for": opts.from ?? ip(),
        cookie: jar.header,
      },
      body: JSON.stringify(body),
    })
    .then((r) => jar.take(r));
}

async function rpcJar<T = unknown>(jar: Jar, path: string, input: unknown = {}) {
  const r = await app.request(`/rpc/${path.replace(/\./g, "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ADMIN, "x-forwarded-for": ip(), cookie: jar.header },
    body: JSON.stringify({ json: input }),
  });
  jar.take(r);
  const j = (await r.json().catch(() => ({}))) as { json?: T & { message?: string; code?: string } };
  return { status: r.status, body: j.json as T & { message?: string; code?: string } };
}

async function newStaff(role = "support") {
  const email = `pk-${Date.now().toString(36)}-${ipSeq++}@neikart.test`;
  const [u] = await q<{ id: string }>(
    `insert into users (name, email, email_verified, role) values ('Passkey test', $1, true, $2) returning id`,
    [email, role],
  );
  await q(
    `insert into auth_accounts (account_id, provider_id, user_id, password) values ($1::text, 'credential', $1::uuid, $2)`,
    [u!.id, await hashPassword(PASSWORD)],
  );
  return { id: u!.id, email };
}

/** First sign-in with the authenticator set-up: a verified admin session and the authenticator secret. */
async function enrol(email: string) {
  const jar = new Jar();
  await post(jar, "/admin/auth/sign-in", { email, password: PASSWORD });
  const setup = (await (await post(jar, "/admin/auth/mfa/setup", { password: PASSWORD })).json()) as { secret: string };
  const confirm = await post(jar, "/admin/auth/mfa/confirm", { code: totpCode(setup.secret) });
  expect(confirm.status).toBe(200);
  return { jar, secret: setup.secret };
}

/** Adds a passkey through the Security page procedures. */
async function addPasskey(jar: Jar, secret: string, key: SoftAuthenticator, name = "MacBook Touch ID") {
  const start = await rpcJar<{ options: { challenge: string } }>(jar, "admin.security.passkeyAddStart", {
    name,
    password: PASSWORD,
    code: totpCode(secret),
  });
  expect(start.status, JSON.stringify(start.body)).toBe(200);
  const finish = await rpcJar<{ passkey: { id: string; name: string } }>(jar, "admin.security.passkeyAddFinish", {
    response: key.register(start.body.options),
  });
  expect(finish.status, JSON.stringify(finish.body)).toBe(200);
  return finish.body.passkey;
}

/** The password step only: returns the jar holding the pending two_factor cookie, and the answer. */
async function passwordStep(email: string) {
  const jar = new Jar();
  const r = await post(jar, "/admin/auth/sign-in", { email, password: PASSWORD });
  return { jar, body: (await r.json()) as { ok: boolean; next: string; passkey?: boolean } };
}

async function options(jar: Jar) {
  const r = await post(jar, "/admin/auth/mfa/passkey/options");
  return { status: r.status, body: (await r.json()) as { challenge: string; allowCredentials?: { id: string }[]; rpId?: string; userVerification?: string; message?: string; restart?: boolean } };
}

describe("staff passkeys", () => {
  beforeAll(() => resetAdminSignInLimits());
  beforeEach(() => resetAdminSignInLimits());

  it("adding one needs a verified admin session, the password and a current code; it's audited", async () => {
    const s = await newStaff();
    // A session that hasn't passed the second step (first sign-in, before set-up) can't add one.
    const fresh = new Jar();
    await post(fresh, "/admin/auth/sign-in", { email: s.email, password: PASSWORD });
    const early = await rpcJar(fresh, "admin.security.passkeyAddStart", { name: "Laptop", password: PASSWORD, code: "123456" });
    expect(early.status).toBe(401);

    const { jar, secret } = await enrol(s.email);
    const wrongCode = totpCode(secret) === "000000" ? "111111" : "000000";
    const badPw = await rpcJar(jar, "admin.security.passkeyAddStart", { name: "Laptop", password: "not-my-password", code: totpCode(secret) });
    expect(badPw.status).toBe(400);
    expect(badPw.body.message).toBe("Password is incorrect.");
    const badCode = await rpcJar(jar, "admin.security.passkeyAddStart", { name: "Laptop", password: PASSWORD, code: wrongCode });
    expect(badCode.status).toBe(400);
    // Finishing without a started request does nothing.
    const key = new SoftAuthenticator();
    const orphan = await rpcJar(jar, "admin.security.passkeyAddFinish", { response: key.register({ challenge: "AAAAAAAAAAAAAAAAAAAAAA" }) });
    expect(orphan.status).toBe(400);

    const added = await addPasskey(jar, secret, key);
    expect(added.name).toBe("MacBook Touch ID");
    const status = await rpcJar<{ passkeys: { id: string; name: string; lastUsedAt: string | null }[] }>(jar, "admin.security.status");
    expect(status.body.passkeys).toEqual([expect.objectContaining({ id: added.id, name: "MacBook Touch ID", lastUsedAt: null })]);
    // Stored apart from the shop's passkeys, under the admin relying party.
    const [row] = await q<{ n: number }>(`select count(*)::int as n from passkeys where user_id = $1`, [s.id]);
    expect(row!.n).toBe(0);
    const [audit] = await q<{ n: number }>(
      `select count(*)::int as n from audit_logs where action = 'staff.passkey.add' and entity_id = $1::text and actor_id = $1::uuid`,
      [s.id],
    );
    expect(audit!.n).toBe(1);
  });

  it("the add challenge is single use, and an answer from another site or without user verification is refused", async () => {
    const s = await newStaff();
    const { jar, secret } = await enrol(s.email);
    const key = new SoftAuthenticator();
    const start = async () =>
      (await rpcJar<{ options: { challenge: string; rp: { id: string }; authenticatorSelection: { userVerification: string } } }>(
        jar,
        "admin.security.passkeyAddStart",
        { name: "Laptop", password: PASSWORD, code: totpCode(secret) },
      )).body.options;
    const o1 = await start();
    expect(o1.rp.id).toBe("localhost");
    expect(o1.authenticatorSelection.userVerification).toBe("required");
    expect((await rpcJar(jar, "admin.security.passkeyAddFinish", { response: key.register(o1, { origin: "http://localhost:3000" }) })).status).toBe(400);
    // The failed try used the challenge up.
    expect((await rpcJar(jar, "admin.security.passkeyAddFinish", { response: key.register(o1) })).status).toBe(400);
    const o2 = await start();
    expect((await rpcJar(jar, "admin.security.passkeyAddFinish", { response: key.register(o2, { noUserVerification: true }) })).status).toBe(400);
    const [n] = await q<{ n: number }>(`select count(*)::int as n from staff_passkeys where user_id = $1`, [s.id]);
    expect(n!.n).toBe(0);
  });

  it("after the password, a passkey finishes the sign-in like an authenticator code", async () => {
    const s = await newStaff("finance");
    const { jar: setupJar, secret } = await enrol(s.email);
    const key = new SoftAuthenticator();
    const added = await addPasskey(setupJar, secret, key);

    const { jar, body } = await passwordStep(s.email);
    expect(body).toEqual({ ok: true, next: "code", passkey: true });
    expect(jar.has("session_token")).toBe(false);
    const o = await options(jar);
    expect(o.status).toBe(200);
    expect(o.body.userVerification).toBe("required");
    expect(o.body.rpId).toBe("localhost");
    expect(o.body.allowCredentials?.map((c) => c.id)).toEqual([key.id]);

    const r = await post(jar, "/admin/auth/mfa/passkey/verify", { response: key.assert(o.body) });
    expect(r.status, await r.clone().text()).toBe(200);
    expect(jar.has("session_token")).toBe(true);
    expect(jar.has("two_factor")).toBe(false);
    expect((await rpcJar(jar, "admin.me")).status).toBe(200);
    const [sess] = await q<{ mfa_at: Date | null; hours: number }>(
      `select mfa_at, extract(epoch from expires_at - created_at) / 3600 as hours from sessions where user_id = $1 order by created_at desc limit 1`,
      [s.id],
    );
    expect(sess!.mfa_at).not.toBeNull();
    expect(Number(sess!.hours)).toBeLessThanOrEqual(12.01);
    const [used] = await q<{ last_used_at: Date | null; counter: number }>(
      `select last_used_at, counter::int from staff_passkeys where id = $1`,
      [added.id],
    );
    expect(used!.last_used_at).not.toBeNull();
    expect(used!.counter).toBe(key.counter);
    const [log] = await q<{ after: { secondStep: string } }>(
      `select after from audit_logs where action = 'admin.sign_in' and entity_id = $1 order by created_at desc limit 1`,
      [s.id],
    );
    expect(log!.after.secondStep).toBe("passkey");

    // The same answer again: the pending step is used up, so it starts over.
    const replay = await post(jar, "/admin/auth/mfa/passkey/verify", { response: key.assert(o.body) });
    expect(replay.status).toBe(401);
  });

  it("never works without the password step first", async () => {
    const s = await newStaff();
    const { jar: setupJar, secret } = await enrol(s.email);
    const key = new SoftAuthenticator();
    await addPasskey(setupJar, secret, key);

    const none = new Jar();
    const o = await options(none);
    expect(o.status).toBe(401);
    expect(o.body.restart).toBe(true);
    const v = await post(none, "/admin/auth/mfa/passkey/verify", { response: key.assert({ challenge: "AAAAAAAAAAAAAAAAAAAAAA" }) });
    expect(v.status).toBe(401);
    // A made-up two_factor cookie isn't accepted either (Better Auth checks its signature).
    const fake = new Jar();
    const forged = await app.request("/admin/auth/mfa/passkey/options", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ADMIN, "x-forwarded-for": ip(), cookie: "tb.two_factor=abc.def" },
      body: "{}",
    });
    fake.take(forged);
    expect(forged.status).toBe(401);
    // Even a verified admin session can't use the second-step routes to make another session.
    expect((await options(setupJar)).status).toBe(401);
    // Better Auth's own routes for this stay closed to the public.
    for (const path of ["/api/auth/two-factor/staff-passkey/options", "/api/auth/two-factor/staff-passkey/verify"])
      expect((await post(new Jar(), path)).status).toBe(404);
  });

  it("refuses someone else's passkey, a used challenge, a missing fingerprint and another site", async () => {
    const a = await newStaff();
    const b = await newStaff();
    const ea = await enrol(a.email);
    const eb = await enrol(b.email);
    const keyA = new SoftAuthenticator();
    const keyB = new SoftAuthenticator();
    await addPasskey(ea.jar, ea.secret, keyA);
    await addPasskey(eb.jar, eb.secret, keyB);

    const { jar } = await passwordStep(b.email);
    let o = await options(jar);
    expect(o.body.allowCredentials?.map((c) => c.id)).toEqual([keyB.id]);
    // A's passkey for B's sign-in.
    expect((await post(jar, "/admin/auth/mfa/passkey/verify", { response: keyA.assert(o.body) })).status).toBe(401);
    // That try used the challenge up: B's own passkey on the same challenge is refused too.
    expect((await post(jar, "/admin/auth/mfa/passkey/verify", { response: keyB.assert(o.body) })).status).toBe(400);
    // No user verification.
    o = await options(jar);
    expect((await post(jar, "/admin/auth/mfa/passkey/verify", { response: keyB.assert(o.body, { noUserVerification: true }) })).status).toBe(401);
    // Signed for the shop site instead of the admin panel.
    o = await options(jar);
    expect((await post(jar, "/admin/auth/mfa/passkey/verify", { response: keyB.assert(o.body, { origin: "http://localhost:3000" }) })).status).toBe(401);
    expect(jar.has("session_token")).toBe(false);

    resetAdminSignInLimits();
    o = await options(jar);
    const good = await post(jar, "/admin/auth/mfa/passkey/verify", { response: keyB.assert(o.body) });
    expect(good.status, await good.clone().text()).toBe(200);

    // After that, an answer with an older sign counter (a cloned key) is refused.
    const again = await passwordStep(b.email);
    o = await options(again.jar);
    expect((await post(again.jar, "/admin/auth/mfa/passkey/verify", { response: keyB.assert(o.body, { counter: 1 }) })).status).toBe(401);
    expect(again.jar.has("session_token")).toBe(false);
  });

  it("a passkey is never a first sign-in for staff, and a shop passkey never counts as the second step", async () => {
    const s = await newStaff();
    const { jar: setupJar, secret } = await enrol(s.email);
    const staffKey = new SoftAuthenticator();
    await addPasskey(setupJar, secret, staffKey);
    // A shop-site passkey row for the same person (as if added from the shop with a phone-code session).
    const shopKey = new SoftAuthenticator("localhost", "http://localhost:3000");
    await q(
      `insert into passkeys (name, public_key, user_id, credential_id, counter, device_type, backed_up)
       values ('Shop phone', $1, $2, $3, 0, 'singleDevice', false)`,
      [Buffer.from(shopKey.publicKeyB64url, "base64url").toString("base64"), s.id, shopKey.id],
    );

    // Better Auth's passkey sign-in on the shop site: no session for staff, with either key.
    for (const key of [shopKey, staffKey]) {
      const jar = new Jar();
      const opt = await app.request("/api/auth/passkey/generate-authenticate-options", {
        headers: { origin: "http://localhost:3000", "x-forwarded-for": ip() },
      });
      jar.take(opt);
      const { challenge } = (await opt.json()) as { challenge: string };
      const r = await post(jar, "/api/auth/passkey/verify-authentication", { response: key.assert({ challenge }, { origin: "http://localhost:3000" }) }, { origin: "http://localhost:3000" });
      expect(r.status).not.toBe(200);
      expect(jar.has("session_token")).toBe(false);
    }

    // The shop passkey for the admin second step: refused.
    const { jar } = await passwordStep(s.email);
    const o = await options(jar);
    expect(o.body.allowCredentials?.map((c) => c.id)).toEqual([staffKey.id]);
    expect((await post(jar, "/admin/auth/mfa/passkey/verify", { response: shopKey.assert(o.body, { origin: ADMIN }) })).status).toBe(401);
    expect(jar.has("session_token")).toBe(false);
  });

  it("removing needs the password; the owner's reset removes them all", async () => {
    const s = await newStaff();
    const { jar, secret } = await enrol(s.email);
    const k1 = new SoftAuthenticator();
    const k2 = new SoftAuthenticator();
    const p1 = await addPasskey(jar, secret, k1, "Laptop");
    await addPasskey(jar, secret, k2, "Phone");

    expect((await rpcJar(jar, "admin.security.passkeyRemove", { id: p1.id, password: "wrong-password" })).status).toBe(400);
    expect((await rpcJar(jar, "admin.security.passkeyRemove", { id: p1.id, password: PASSWORD })).status).toBe(200);
    // Not someone else's, and not twice.
    expect((await rpcJar(jar, "admin.security.passkeyRemove", { id: p1.id, password: PASSWORD })).status).toBe(404);
    const [removed] = await q<{ before: { passkey: string } }>(
      `select before from audit_logs where action = 'staff.passkey.remove' and entity_id = $1`,
      [s.id],
    );
    expect(removed!.before.passkey).toBe("Laptop");
    // The removed key no longer works.
    const step = await passwordStep(s.email);
    const o = await options(step.jar);
    expect(o.body.allowCredentials?.map((c) => c.id)).toEqual([k2.id]);
    expect((await post(step.jar, "/admin/auth/mfa/passkey/verify", { response: k1.assert(o.body) })).status).toBe(401);

    // Owner resets the second step (lost laptop): passkeys go with the authenticator, every session ends.
    const owner = await signIn(OWNER_PHONE);
    await ok("admin.staff.resetMfa", { id: s.id, reason: "Lost laptop" }, owner);
    const [n] = await q<{ n: number }>(`select count(*)::int as n from staff_passkeys where user_id = $1`, [s.id]);
    expect(n!.n).toBe(0);
    const [audit] = await q<{ before: { passkeys: number } }>(
      `select before from audit_logs where action = 'staff.mfa_reset' and entity_id = $1`,
      [s.id],
    );
    expect(audit!.before.passkeys).toBe(1);
    expect((await passwordStep(s.email)).body).toEqual({ ok: true, next: "setup" });
  });

  it("wrong passkeys count towards the lockout (per person, from any address)", async () => {
    const s = await newStaff();
    const { jar: setupJar, secret } = await enrol(s.email);
    const key = new SoftAuthenticator();
    await addPasskey(setupJar, secret, key);
    const other = new SoftAuthenticator();
    const { jar } = await passwordStep(s.email);
    for (let i = 0; i < 5; i++) {
      const o = await options(jar);
      expect(o.status).toBe(200);
      expect((await post(jar, "/admin/auth/mfa/passkey/verify", { response: other.assert(o.body) })).status).toBe(401);
    }
    const locked = await options(jar);
    expect(locked.status).toBe(429);
    const v = await post(jar, "/admin/auth/mfa/passkey/verify", { response: key.assert({ challenge: "AAAAAAAAAAAAAAAAAAAAAA" }) });
    expect(v.status).toBe(429);
    // The authenticator code path is locked for this person too.
    expect((await post(jar, "/admin/auth/mfa/verify", { code: totpCode(secret), method: "totp" })).status).toBe(429);
  });

  it("respects Better Auth's own second-step lock", async () => {
    const s = await newStaff();
    const { jar: setupJar, secret } = await enrol(s.email);
    const key = new SoftAuthenticator();
    await addPasskey(setupJar, secret, key);
    const { jar } = await passwordStep(s.email);
    await q(`update two_factors set locked_until = now() + interval '10 minutes' where user_id = $1`, [s.id]);
    expect((await options(jar)).status).toBe(429);
  });

  it("without a passkey the second step says so, and the code still works", async () => {
    const s = await newStaff();
    const { secret } = await enrol(s.email);
    const { jar, body } = await passwordStep(s.email);
    expect(body).toEqual({ ok: true, next: "code" });
    const o = await options(jar);
    expect(o.status).toBe(400);
    const r = await post(jar, "/admin/auth/mfa/verify", { code: totpCode(secret), method: "totp" });
    expect(r.status).toBe(200);
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { hashPassword } from "better-auth/crypto";
import type { AdminSecurityStatus } from "@toumun/contracts";
import { app } from "../src/app";
import { totpCode } from "../src/lib/totp";
import { resetAdminSignInLimits } from "../src/modules/admin/password-sign-in";
import { q } from "./helpers";

/** Staff make a fresh set of backup codes for themselves (user menu → Security): password + current code, old ones die. */

const ORIGIN = "http://localhost:3002";
const PASSWORD = "staff-password-for-codes-1";
let seq = 0;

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
  get header() {
    return [...this.map].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

const ip = () => `10.92.${Math.floor(seq / 200)}.${(seq++ % 200) + 1}`;

const post = (jar: Jar, path: string, body: unknown) =>
  app
    .request(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        "x-forwarded-for": ip(),
        cookie: jar.header,
      },
      body: JSON.stringify(body),
    })
    .then((r) => jar.take(r));

async function call<T>(jar: Jar, path: string, input: unknown = {}) {
  const res = await app.request(`/rpc/${path.replace(/\./g, "/")}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, cookie: jar.header },
    body: JSON.stringify({ json: input }),
  });
  const body = (await res.json()) as { json: T & { code?: string; message?: string } };
  return { status: res.status, data: body.json };
}

/** A staff member with a password and an authenticator, signed in to a verified session. */
async function enrolledStaff() {
  const email = `codes-${Date.now().toString(36)}-${seq++}@neikart.test`;
  const [u] = await q<{ id: string }>(
    `insert into users (name, email, email_verified, role) values ('Codes test', $1, true, 'support') returning id`,
    [email],
  );
  await q(
    `insert into auth_accounts (account_id, provider_id, user_id, password) values ($1::text, 'credential', $1::uuid, $2)`,
    [u!.id, await hashPassword(PASSWORD)],
  );
  const jar = new Jar();
  expect(
    await (await post(jar, "/admin/auth/sign-in", { email, password: PASSWORD })).json(),
  ).toEqual({ ok: true, next: "setup" });
  const setup = (await (
    await post(jar, "/admin/auth/mfa/setup", { password: PASSWORD })
  ).json()) as { secret: string; backupCodes: string[] };
  expect(
    (await post(jar, "/admin/auth/mfa/confirm", { code: totpCode(setup.secret) })).status,
  ).toBe(200);
  return { id: u!.id, email, jar, secret: setup.secret, backupCodes: setup.backupCodes };
}

/** Signs in afresh with the password and a backup code; returns the HTTP status of the code step. */
async function signInWithBackup(email: string, code: string) {
  const jar = new Jar();
  expect(
    await (await post(jar, "/admin/auth/sign-in", { email, password: PASSWORD })).json(),
  ).toEqual({ ok: true, next: "code" });
  return (await post(jar, "/admin/auth/mfa/verify", { code, method: "backup" })).status;
}

const wrongCode = (secret: string) => (totpCode(secret) === "000000" ? "111111" : "000000");

describe("staff regenerate their own backup codes", () => {
  beforeEach(() => resetAdminSignInLimits());

  it("shows the authenticator status and how many codes are left", async () => {
    const s = await enrolledStaff();
    const st = await call<AdminSecurityStatus>(s.jar, "admin.security.status");
    expect(st.status).toBe(200);
    expect(st.data).toMatchObject({ email: s.email, mfaEnabled: true, backupCodesLeft: 10 });
    expect(st.data.backupCodesIssuedAt).not.toBeNull();
    expect(st.data.sessionStartedAt).not.toBeNull();
  });

  it("needs the password and a current code; wrong ones change nothing", async () => {
    const s = await enrolledStaff();
    const before = await q<{ backup_codes: string }>(
      `select backup_codes from two_factors where user_id = $1`,
      [s.id],
    );

    const badCode = await call(s.jar, "admin.security.regenerateBackupCodes", {
      password: PASSWORD,
      code: wrongCode(s.secret),
    });
    expect(badCode.status).toBe(400);
    expect(badCode.data.message).toMatch(/code didn't work/);

    const badPassword = await call(s.jar, "admin.security.regenerateBackupCodes", {
      password: "not-my-password",
      code: totpCode(s.secret),
    });
    expect(badPassword.status).toBe(400);
    expect(badPassword.data.message).toBe("Password is incorrect.");

    const malformed = await call(s.jar, "admin.security.regenerateBackupCodes", {
      password: PASSWORD,
      code: "12ab",
    });
    expect(malformed.status).toBe(400);

    expect(await q(`select backup_codes from two_factors where user_id = $1`, [s.id])).toEqual(
      before,
    );
    const [n] = await q<{ n: number }>(
      `select count(*)::int as n from audit_logs where action = 'staff.mfa_backup_codes_regenerated' and entity_id = $1`,
      [s.id],
    );
    expect(n!.n).toBe(0);
  });

  it("makes 10 new codes once, kills the old ones and records it", async () => {
    const s = await enrolledStaff();
    const res = await call<{ backupCodes: string[]; issuedAt: string }>(
      s.jar,
      "admin.security.regenerateBackupCodes",
      {
        password: PASSWORD,
        code: ` ${totpCode(s.secret).slice(0, 3)} ${totpCode(s.secret).slice(3)} `,
      },
    );
    expect(res.status, JSON.stringify(res.data)).toBe(200);
    const codes = res.data.backupCodes;
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[A-Za-z0-9]{5}-[A-Za-z0-9]{5}$/);
    expect(codes.some((c) => s.backupCodes.includes(c))).toBe(false);

    // Stored encrypted, never in plain text.
    const [row] = await q<{ backup_codes: string }>(
      `select backup_codes from two_factors where user_id = $1`,
      [s.id],
    );
    expect(row!.backup_codes).not.toContain(codes[0]);

    // Audited without the codes themselves.
    const [log] = await q<{ actor_id: string; after: Record<string, unknown> }>(
      `select actor_id, after from audit_logs where action = 'staff.mfa_backup_codes_regenerated' and entity_id = $1`,
      [s.id],
    );
    expect(log!.actor_id).toBe(s.id);
    expect(JSON.stringify(log!.after)).not.toContain(codes[0]);

    // The old codes no longer sign in; a new one does, once.
    expect(await signInWithBackup(s.email, s.backupCodes[0]!)).toBe(401);
    resetAdminSignInLimits();
    expect(await signInWithBackup(s.email, codes[0]!)).toBe(200);
    resetAdminSignInLimits();
    expect(await signInWithBackup(s.email, codes[0]!)).toBe(401);

    const st = await call<AdminSecurityStatus>(s.jar, "admin.security.status");
    expect(st.data.backupCodesLeft).toBe(9);
  });

  it("locks after five wrong tries, like sign-in", async () => {
    const s = await enrolledStaff();
    for (let i = 0; i < 5; i++)
      expect(
        (
          await call(s.jar, "admin.security.regenerateBackupCodes", {
            password: "guess-" + i,
            code: totpCode(s.secret),
          })
        ).status,
      ).toBe(400);
    const locked = await call(s.jar, "admin.security.regenerateBackupCodes", {
      password: PASSWORD,
      code: totpCode(s.secret),
    });
    expect(locked.status).toBe(429);
    expect(locked.data.message).toMatch(/Too many wrong tries/);
  });

  it("is for verified staff sessions only", async () => {
    // A staff member who hasn't finished setting up the authenticator can't use it.
    const email = `codes-new-${Date.now().toString(36)}@neikart.test`;
    const [u] = await q<{ id: string }>(
      `insert into users (name, email, email_verified, role) values ('New', $1, true, 'finance') returning id`,
      [email],
    );
    await q(
      `insert into auth_accounts (account_id, provider_id, user_id, password) values ($1::text, 'credential', $1::uuid, $2)`,
      [u!.id, await hashPassword(PASSWORD)],
    );
    const jar = new Jar();
    await post(jar, "/admin/auth/sign-in", { email, password: PASSWORD });
    expect((await call(jar, "admin.security.status")).status).toBe(401);
    expect(
      (
        await call(jar, "admin.security.regenerateBackupCodes", {
          password: PASSWORD,
          code: "123456",
        })
      ).status,
    ).toBe(401);
  });
});

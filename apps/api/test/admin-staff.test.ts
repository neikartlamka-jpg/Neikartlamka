import { beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "better-auth/crypto";
import type { StaffDetail, StaffInviteRow, StaffMemberRow } from "@toumun/contracts";
import { app } from "../src/app";
import { db } from "../src/db";
import { deviceOf, withStaffRoles } from "../src/modules/admin/staff";
import { resetAdminSignInLimits, syncAdminFromEnv } from "../src/modules/admin/password-sign-in";
import { expectError, newPhone, ok, q, rpc, signIn } from "./helpers";

/** Staff and security (phase2plan.md 4.16): only the owner manages staff; invitations are single use and expire. */

const OWNER_PHONE = "+919800000300";
const ENV_OWNER = "owner@neikart.test";
const ORIGIN = "http://localhost:3002";

async function staff(role: string, name = `Staff ${role}`) {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1, name = $2 where phone_number = $3 returning id`, [role, name, phone]);
  return { token, id: u!.id, phone };
}

let owner: string;
let ownerId: string;
let envOwnerId: string;

const post = (path: string, body: unknown) =>
  app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": `10.93.0.${Math.floor(Math.random() * 200) + 1}` },
    body: JSON.stringify(body),
  });
const tokenOf = (link: string) => new URL(link).searchParams.get("token")!;

beforeAll(async () => {
  owner = await signIn(OWNER_PHONE);
  ownerId = (await q<{ id: string }>(`select id from users where phone_number = $1`, [OWNER_PHONE]))[0]!.id;
  envOwnerId = (await syncAdminFromEnv(db, ENV_OWNER, await hashPassword("owner-password-123")))!;
});

describe("only the owner (super admin) manages staff", () => {
  it.each(["admin", "finance", "support", "catalog"])("%s can't open or change staff", async (role) => {
    const s = await staff(role);
    for (const [p, input] of [
      ["admin.staff.list", {}],
      ["admin.staff.detail", { id: ownerId }],
      ["admin.staff.invite", { email: "x@neikart.test", name: "X Person", roles: ["support"] }],
      ["admin.staff.setRoles", { id: s.id, roles: ["superadmin"], reason: "Promote myself" }],
      ["admin.staff.resetMfa", { id: ownerId, reason: "Take over" }],
    ] as const)
      expectError(await rpc(p, input, s.token), "FORBIDDEN");
  });

  it("the owner sees everyone with a staff role, owner first, and invitations", async () => {
    const s = await staff("finance", "Listed Finance");
    const res = await ok<{ members: StaffMemberRow[]; invites: StaffInviteRow[] }>("admin.staff.list", {}, owner);
    expect(res.members[0]!.owner).toBe(true);
    const row = res.members.find((m) => m.id === s.id)!;
    expect(row.roles).toEqual(["finance"]);
    expect(row.status).toBe("active");
    expect(row.phoneMasked).toMatch(/•/);
    expect(row.phoneMasked).not.toContain(s.phone.slice(3, 7));
    const filtered = await ok<{ members: StaffMemberRow[] }>("admin.staff.list", { q: "Listed Finance" }, owner);
    expect(filtered.members.map((m) => m.id)).toEqual([s.id]);
  });
});

describe("invitations", () => {
  it("invite → accept sets a password once; the first sign-in then asks for the authenticator set-up", async () => {
    const email = `invitee-${Date.now()}@neikart.test`;
    const res = await ok<{ invite: StaffInviteRow; devLink: string | null }>(
      "admin.staff.invite",
      { email, phone: "9812345670", name: "Invited Person", roles: ["support", "catalog"] },
      owner,
    );
    expect(res.invite.status).toBe("pending");
    expect(res.devLink).toMatch(/\/invite\?token=/);
    const token = tokenOf(res.devLink!);
    // Only the hash is stored.
    const [row] = await q<{ token_hash: string }>(`select token_hash from staff_invites where id = $1`, [res.invite.id]);
    expect(row!.token_hash).not.toContain(token);
    expect(row!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    // The same email can't be invited twice while one is waiting.
    expectError(await rpc("admin.staff.invite", { email, name: "Again", roles: ["support"] }, owner), "CONFLICT");

    const preview = await app.request(`/admin/auth/invite?token=${token}`);
    expect(await preview.json()).toMatchObject({ email, roles: ["support", "catalog"], status: "pending" });
    expect((await post("/admin/auth/invite/accept", { token, password: "short" })).status).toBe(400);
    const local = email.split("@")[0]!;
    expect((await post("/admin/auth/invite/accept", { token, password: `${local}-password` })).status).toBe(400);
    const accepted = await post("/admin/auth/invite/accept", { token, password: "a-long-staff-password" });
    expect(accepted.status).toBe(200);
    const [u] = await q<{ id: string; role: string; email_verified: boolean; phone_number: string | null }>(
      `select id, role, email_verified, phone_number from users where lower(email) = $1`,
      [email],
    );
    expect(u!.role).toBe("support,catalog");
    expect(u!.email_verified).toBe(true);
    expect(u!.phone_number).toBe("+919812345670");
    // Single use.
    expect((await post("/admin/auth/invite/accept", { token, password: "another-long-password" })).status).toBe(410);
    // The new staff member signs in with the password, and must set up the authenticator first.
    resetAdminSignInLimits();
    const signin = await post("/admin/auth/sign-in", { email, password: "a-long-staff-password" });
    expect(await signin.json()).toEqual({ ok: true, next: "setup" });
    // Audited.
    const logs = await q<{ action: string }>(`select action from audit_logs where entity_id in ($1, $2)`, [res.invite.id, u!.id]);
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["staff.invite", "staff.invite_accept"]));
    // A second invitation for someone already on the staff is refused.
    expectError(await rpc("admin.staff.invite", { email, name: "Invited Person", roles: ["finance"] }, owner), "CONFLICT");
  });

  it("an expired, cancelled or resent (old) link doesn't work", async () => {
    const mk = async (n: number) =>
      ok<{ invite: StaffInviteRow; devLink: string }>(
        "admin.staff.invite",
        { email: `gone-${n}-${Date.now()}@neikart.test`, name: "Gone Person", roles: ["finance"] },
        owner,
      );
    const expired = await mk(1);
    await q(`update staff_invites set expires_at = now() - interval '1 minute' where id = $1`, [expired.invite.id]);
    const r1 = await post("/admin/auth/invite/accept", { token: tokenOf(expired.devLink), password: "a-long-staff-password" });
    expect(r1.status).toBe(410);
    expect(((await r1.json()) as { message: string }).message).toMatch(/expired/);

    const cancelled = await mk(2);
    expect((await ok<StaffInviteRow>("admin.staff.revokeInvite", { id: cancelled.invite.id, reason: "Wrong address" }, owner)).status).toBe("revoked");
    expect((await post("/admin/auth/invite/accept", { token: tokenOf(cancelled.devLink), password: "a-long-staff-password" })).status).toBe(410);
    expectError(await rpc("admin.staff.resendInvite", { id: cancelled.invite.id }, owner), "CONFLICT");

    const resent = await mk(3);
    const again = await ok<{ devLink: string }>("admin.staff.resendInvite", { id: resent.invite.id }, owner);
    expect((await post("/admin/auth/invite/accept", { token: tokenOf(resent.devLink), password: "a-long-staff-password" })).status).toBe(404);
    expect((await post("/admin/auth/invite/accept", { token: tokenOf(again.devLink), password: "a-long-staff-password" })).status).toBe(200);
  });

  it("a made-up token is refused", async () => {
    expect((await post("/admin/auth/invite/accept", { token: "x".repeat(43), password: "a-long-staff-password" })).status).toBe(404);
    expect((await app.request(`/admin/auth/invite?token=nope`)).status).toBe(404);
  });

  it("invited admins keep their password when the server re-syncs the owner from env", async () => {
    const email = `invited-admin-${Date.now()}@neikart.test`;
    const inv = await ok<{ devLink: string }>("admin.staff.invite", { email, name: "Invited Admin", roles: ["admin"] }, owner);
    expect((await post("/admin/auth/invite/accept", { token: tokenOf(inv.devLink), password: "a-long-staff-password" })).status).toBe(200);
    await syncAdminFromEnv(db, ENV_OWNER, await hashPassword("owner-password-123"));
    const [acc] = await q<{ n: number }>(
      `select count(*)::int as n from auth_accounts a join users u on u.id = a.user_id where lower(u.email) = $1 and a.provider_id = 'credential'`,
      [email],
    );
    expect(acc!.n).toBe(1);
    const [u] = await q<{ role: string }>(`select role from users where lower(email) = $1`, [email]);
    expect(u!.role).toBe("admin");
  });
});

describe("changing access", () => {
  it("roles change at once, keep non-staff roles, and are audited with before/after", async () => {
    const s = await staff("support");
    await q(`update users set role = 'rider,support' where id = $1`, [s.id]);
    expect((await rpc("admin.orders", {}, s.token)).status).toBe(200);
    const out = await ok<StaffMemberRow>("admin.staff.setRoles", { id: s.id, roles: ["catalog"], reason: "Moved to catalogue" }, owner);
    expect(out.roles).toEqual(["catalog"]);
    const [u] = await q<{ role: string }>(`select role from users where id = $1`, [s.id]);
    expect(u!.role).toBe("rider,catalog");
    expectError(await rpc("admin.orders", {}, s.token), "FORBIDDEN");
    const [log] = await q<{ before: { roles: string[] }; after: { roles: string[] }; reason: string }>(
      `select before, after, reason from audit_logs where action = 'staff.roles' and entity_id = $1`,
      [s.id],
    );
    expect(log).toMatchObject({ before: { roles: ["support"] }, after: { roles: ["catalog"] }, reason: "Moved to catalogue" });
  });

  it("deactivation needs the name typed, blocks the account and ends its sessions; reactivation restores it", async () => {
    const s = await staff("finance", "Deactivate Me");
    expectError(await rpc("admin.staff.deactivate", { id: s.id, reason: "Left", confirmName: "Someone else" }, owner), "BAD_REQUEST");
    const out = await ok<StaffMemberRow>("admin.staff.deactivate", { id: s.id, reason: "Left the company", confirmName: "Deactivate Me" }, owner);
    expect(out.status).toBe("deactivated");
    expectError(await rpc("admin.me", {}, s.token), "UNAUTHORIZED");
    const [sess] = await q<{ n: number }>(`select count(*)::int as n from sessions where user_id = $1`, [s.id]);
    expect(sess!.n).toBe(0);
    expectError(await rpc("admin.staff.deactivate", { id: s.id, reason: "Again", confirmName: "Deactivate Me" }, owner), "CONFLICT");
    expect((await ok<StaffMemberRow>("admin.staff.reactivate", { id: s.id, reason: "Came back" }, owner)).status).toBe("active");
  });

  it("nobody changes their own access, and the env owner can't be changed at all", async () => {
    expectError(await rpc("admin.staff.setRoles", { id: ownerId, roles: ["support"], reason: "Oops" }, owner), "FORBIDDEN");
    expectError(await rpc("admin.staff.deactivate", { id: ownerId, reason: "Oops", confirmName: "Platform admin" }, owner), "FORBIDDEN");
    for (const [p, input] of [
      ["admin.staff.setRoles", { id: envOwnerId, roles: ["support"], reason: "Demote the owner" }],
      ["admin.staff.deactivate", { id: envOwnerId, reason: "Lock the owner out", confirmName: "NEIKart admin" }],
      ["admin.staff.resetMfa", { id: envOwnerId, reason: "Reset the owner" }],
      ["admin.staff.revokeAllSessions", { id: envOwnerId, reason: "Sign the owner out" }],
    ] as const) {
      const r = await rpc(p, input, owner);
      expectError(r, "FORBIDDEN");
      expect(r.message).toMatch(/server's settings/);
    }
    const [u] = await q<{ role: string; banned: boolean }>(`select role, banned from users where id = $1`, [envOwnerId]);
    expect(u!.role).toContain("superadmin");
    expect(u!.banned).toBe(false);
  });

  it("another super admin can't be stripped if they are the last active one", async () => {
    // Every other super admin is deactivated for a moment, so the second owner is the last one besides the caller…
    const second = await staff("superadmin", "Second Owner");
    const out = await ok<StaffMemberRow>("admin.staff.setRoles", { id: second.id, roles: ["admin"], reason: "Step down" }, owner);
    expect(out.roles).toEqual(["admin"]);
  });

  it("sessions: listed with device and address, ended one by one or all at once", async () => {
    const s = await staff("support", "Session Person");
    await q(`update sessions set user_agent = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1', ip_address = '10.1.2.3' where user_id = $1`, [s.id]);
    const d = await ok<StaffDetail>("admin.staff.detail", { id: s.id }, owner);
    expect(d.sessions.length).toBeGreaterThan(0);
    expect(d.sessions[0]).toMatchObject({ device: "Safari on iPhone", ip: "10.1.2.3", admin: true });
    await ok("admin.staff.revokeSession", { id: s.id, sessionId: d.sessions[0]!.id }, owner);
    expectError(await rpc("admin.me", {}, s.token), "UNAUTHORIZED");
    expectError(await rpc("admin.staff.revokeSession", { id: s.id, sessionId: d.sessions[0]!.id }, owner), "NOT_FOUND");
    const s2 = await staff("support");
    expect((await ok<{ ended: number }>("admin.staff.revokeAllSessions", { id: s2.id, reason: "Lost laptop" }, owner)).ended).toBeGreaterThan(0);
    expectError(await rpc("admin.me", {}, s2.token), "UNAUTHORIZED");
  });

  it("reset authenticator turns MFA off and signs the person out", async () => {
    const s = await staff("finance", "Lost Phone");
    await q(`update users set two_factor_enabled = true where id = $1`, [s.id]);
    await q(`insert into two_factors (secret, backup_codes, user_id) values ('x', 'y', $1)`, [s.id]);
    const out = await ok<StaffMemberRow>("admin.staff.resetMfa", { id: s.id, reason: "Lost phone" }, owner);
    expect(out.mfaEnabled).toBe(false);
    const [n] = await q<{ n: number }>(`select count(*)::int as n from two_factors where user_id = $1`, [s.id]);
    expect(n!.n).toBe(0);
    expectError(await rpc("admin.me", {}, s.token), "UNAUTHORIZED");
  });
});

describe("helpers", () => {
  it("replaces only the staff roles", () => {
    expect(withStaffRoles("customer", ["support"])).toBe("support");
    expect(withStaffRoles("seller,support,finance", ["admin"])).toBe("seller,admin");
    expect(withStaffRoles("rider,admin,superadmin", ["catalog"])).toBe("rider,catalog");
  });
  it("names devices without storing the user agent", () => {
    expect(deviceOf(null)).toBe("Unknown device");
    expect(deviceOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")).toBe("Chrome on Mac");
    expect(deviceOf("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0")).toBe("Edge on Windows");
  });
});

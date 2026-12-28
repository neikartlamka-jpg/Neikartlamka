import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Context as HonoContext } from "hono";
import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { hasRole, ROLE_PERMISSIONS, rolesOf, STAFF_ROLE_LABEL, STAFF_ROLES, staffRolesOf, type StaffRole } from "@toumun/auth";
import type { StaffInvitePreview, StaffInviteRow, StaffMemberRow, StaffSessionRow } from "@toumun/contracts";
import { normalizeIndianMobile } from "@toumun/utils/phone";
import { badRequest, conflict, notFound, os, requireStaff, recentSecondStep } from "../../orpc";
import type { Db, Tx } from "../../db";
import { db as defaultDb } from "../../db";
import { adminLink, env, isProd } from "../../env";
import { sendEmail } from "../../lib/notify";
import { isPlaceholderEmail, maskPhone } from "../../lib/pii";
import { audit, iso, isoOrNull } from "./audit";
import { resetMfa as clearMfa } from "./mfa";
import { requestIp } from "../../lib/client-ip";

/**
 * Staff and security (phase2plan.md 4.16; contract packages/contracts/src/admin-staff.ts). Only the owner
 * (`staff.manage`). Rules that keep the panel safe:
 *  - The owner's account (ADMIN_EMAIL on the server) can't be demoted, deactivated, reset or signed out by anyone
 *    else here; it is managed from the server's settings only.
 *  - Nobody changes their own roles or deactivates themselves, and the last active owner can't be removed.
 *  - Invitations: random 32-byte token, only its SHA-256 is stored, valid 72 hours, single use. Accepting sets a
 *    password (hashed by Better Auth's scrypt) and the first sign-in then forces the authenticator set-up.
 *  - Deactivating blocks the account (users.banned) and ends every session; requireStaff refuses it at once.
 */

type Exec = Db | Tx;
const INVITE_HOURS = 72;
const STAFF_SET = new Set<string>(["support", "finance", "catalog", "admin", "superadmin"]);

const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
const ownerEmail = () => env.ADMIN_EMAIL?.trim().toLowerCase() ?? null;
const isOwnerEmail = (email: string | null) => Boolean(email && ownerEmail() && email.toLowerCase() === ownerEmail());

/** users.role with the staff roles replaced (customer, seller and rider roles stay). */
export function withStaffRoles(role: string | null, staff: readonly StaffRole[]): string {
  const keep = rolesOf(role).filter((r) => !STAFF_SET.has(r));
  const all = [...keep.filter((r) => r !== "customer"), ...staff];
  return (all.length ? all : ["customer"]).join(",");
}

/** "Chrome on Mac", "Safari on iPhone"… from a user agent; never the full string. */
export function deviceOf(ua: string | null): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : /okhttp|Expo|CFNetwork|Dalvik/i.test(ua)
              ? "NEIKart app"
              : null;
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Mac OS X|Macintosh/.test(ua)
          ? "Mac"
          : /Windows/.test(ua)
            ? "Windows"
            : /Linux/.test(ua)
              ? "Linux"
              : null;
  if (!browser && !os) return "Unknown device";
  return [browser, os].filter(Boolean).join(" on ");
}

type MemberDb = {
  id: string;
  name: string;
  email: string | null;
  phone_number: string | null;
  role: string;
  banned: boolean;
  two_factor_enabled: boolean | null;
  created_at: Date;
  last_at: Date | null;
  last_ip: string | null;
  active: number;
};

const memberSelect = (where: ReturnType<typeof sql>) => sql`
  select u.id, u.name, u.email, u.phone_number, u.role, u.banned, u.two_factor_enabled, u.created_at,
    l.created_at as last_at, l.ip as last_ip,
    (select count(*)::int from sessions s where s.user_id = u.id and s.mfa_at is not null and s.expires_at > now()
      and s.updated_at > now() - interval '15 minutes' and s.created_at > now() - interval '12 hours') as active
  from users u
  left join lateral (select a.created_at, a.ip from audit_logs a where a.actor_id = u.id and a.action in ('admin.sign_in', 'staff.mfa_enabled')
    order by a.seq desc limit 1) l on true
  where ${where}`;

const STAFF_WHERE = sql`(',' || u.role || ',') ~ ',(support|finance|catalog|admin|superadmin),'`;

function toMember(r: MemberDb, meId: string): StaffMemberRow {
  return {
    id: r.id,
    name: r.name || "Unnamed",
    email: r.email && !isPlaceholderEmail(r.email) ? r.email : null,
    phoneMasked: maskPhone(r.phone_number),
    roles: staffRolesOf(r.role),
    status: r.banned ? "deactivated" : "active",
    owner: isOwnerEmail(r.email),
    me: r.id === meId,
    mfaEnabled: Boolean(r.two_factor_enabled),
    lastSignInAt: isoOrNull(r.last_at),
    lastSignInIp: r.last_ip,
    activeSessions: r.active,
    createdAt: iso(r.created_at),
  };
}

async function member(db: Exec, id: string, meId: string) {
  const r = await db.execute<MemberDb>(memberSelect(sql`u.id = ${id} and ${STAFF_WHERE}`));
  const row = r.rows[0];
  if (!row) throw notFound("Staff member");
  return { row, out: toMember(row, meId) };
}

type InviteDb = {
  id: string;
  email: string;
  phone: string | null;
  name: string | null;
  roles: string;
  expires_at: Date;
  accepted_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
  invited_name?: string | null;
};

const inviteStatus = (r: InviteDb): StaffInviteRow["status"] =>
  r.accepted_at ? "accepted" : r.revoked_at ? "revoked" : new Date(r.expires_at) <= new Date() ? "expired" : "pending";

const toInvite = (r: InviteDb): StaffInviteRow => ({
  id: r.id,
  email: r.email,
  phone: r.phone,
  name: r.name,
  roles: staffRolesOf(r.roles),
  status: inviteStatus(r),
  invitedBy: r.invited_name ?? null,
  createdAt: iso(r.created_at),
  expiresAt: iso(r.expires_at),
  acceptedAt: isoOrNull(r.accepted_at),
});

/** Refuses changes to the owner's account and to the caller's own access. */
function guard(target: StaffMemberRow, what: "roles" | "deactivate" | "reset" | "sessions") {
  if (target.owner && !(what === "sessions" && target.me))
    throw new ORPCError("FORBIDDEN", {
      message: "The owner's account is managed from the server's settings and can't be changed here.",
    });
  if (target.me && what !== "sessions")
    throw new ORPCError("FORBIDDEN", {
      message: "You can't change your own access. Ask another owner to do it.",
    });
}

async function assertAnotherOwner(db: Exec, exceptId: string) {
  const r = await db.execute(sql`
    select 1 from users u where u.id <> ${exceptId} and not u.banned and (',' || u.role || ',') like '%,superadmin,%' limit 1`);
  if (!r.rows[0]) throw conflict("There must always be at least one active owner (super admin).");
}

// Reading ------------------------------------------------------------------------------------------------------

const list = os.admin.staff.list.use(requireStaff("staff.manage")).handler(async ({ input, context }) => {
  const like = input.q ? `%${input.q.replace(/[%_\\]/g, (m) => `\\${m}`)}%` : null;
  const [members, invites] = await Promise.all([
    context.db.execute<MemberDb>(
      memberSelect(sql`${STAFF_WHERE} ${like ? sql`and (u.name ilike ${like} or u.email ilike ${like})` : sql``}`),
    ),
    context.db.execute<InviteDb>(sql`
      select i.*, u.name as invited_name from staff_invites i left join users u on u.id = i.invited_by
      where i.accepted_at is null ${like ? sql`and (i.name ilike ${like} or i.email ilike ${like})` : sql``}
      order by i.created_at desc limit 200`),
  ]);
  const rows = members.rows.map((m) => toMember(m, context.user.id));
  // Owner first, then active before deactivated, then by name.
  rows.sort(
    (a, b) =>
      Number(b.owner) - Number(a.owner) ||
      Number(a.status === "deactivated") - Number(b.status === "deactivated") ||
      a.name.localeCompare(b.name),
  );
  return {
    members: rows,
    invites: invites.rows.map(toInvite),
    roles: STAFF_ROLES.map((role) => ({ role, label: STAFF_ROLE_LABEL[role], permissions: [...ROLE_PERMISSIONS[role]] })),
  };
});

const directory = os.admin.staff.directory.use(requireStaff(["audit.view", "staff.manage"])).handler(async ({ context }) => {
  const r = await context.db.execute<{ id: string; name: string; role: string }>(sql`
    select u.id, u.name, u.role from users u
    where ${STAFF_WHERE} or exists (select 1 from audit_logs a where a.actor_id = u.id and a.actor_role ~ '(support|finance|catalog|admin|superadmin)')
    order by u.name limit 500`);
  return r.rows.map((u) => ({ id: u.id, name: u.name || "Unnamed", roles: staffRolesOf(u.role) }));
});

const detail = os.admin.staff.detail.use(requireStaff("staff.manage")).handler(async ({ input, context }) => {
  const { out } = await member(context.db, input.id, context.user.id);
  const [sessions, activity] = await Promise.all([
    context.db.execute<{
      id: string;
      created_at: Date;
      updated_at: Date;
      expires_at: Date;
      ip_address: string | null;
      user_agent: string | null;
      mfa_at: Date | null;
    }>(sql`
      select id, created_at, updated_at, expires_at, ip_address, user_agent, mfa_at from sessions
      where user_id = ${input.id} and expires_at > now()
        and (mfa_at is null or (updated_at > now() - interval '15 minutes' and created_at > now() - interval '12 hours'))
      order by updated_at desc limit 50`),
    context.db.execute<{ id: string; action: string; actor_name: string | null; reason: string | null; ip: string | null; created_at: Date }>(sql`
      select a.id, a.action, u.name as actor_name, a.reason, a.ip, a.created_at from audit_logs a left join users u on u.id = a.actor_id
      where (a.entity_type = 'user' and a.entity_id = ${input.id}) or (a.actor_id = ${input.id} and a.action like 'admin.sign_in%')
      order by a.seq desc limit 40`),
  ]);
  const currentId = context.session?.session.id;
  return {
    member: out,
    sessions: sessions.rows.map(
      (s): StaffSessionRow => ({
        id: s.id,
        createdAt: iso(s.created_at),
        lastSeenAt: iso(s.updated_at),
        expiresAt: iso(s.expires_at),
        ip: s.ip_address || null,
        device: deviceOf(s.user_agent),
        admin: Boolean(s.mfa_at),
        current: s.id === currentId,
      }),
    ),
    activity: activity.rows.map((a) => ({
      id: a.id,
      action: a.action,
      actorName: a.actor_name,
      reason: a.reason,
      ip: a.ip,
      createdAt: iso(a.created_at),
    })),
  };
});

// Invitations --------------------------------------------------------------------------------------------------

async function sendInviteEmail(to: string, name: string, roles: StaffRole[], link: string, invitedBy: string) {
  const roleNames = roles.map((r) => STAFF_ROLE_LABEL[r]).join(", ");
  await sendEmail(
    to,
    "You're invited to the NEIKart admin panel",
    [
      `Hi ${name},`,
      "",
      `${invitedBy} has invited you to the NEIKart admin panel as: ${roleNames}.`,
      "",
      `Open this link within ${INVITE_HOURS} hours to choose your password:`,
      link,
      "",
      "After that you sign in with your email and password, and set up an authenticator app on your phone (Google Authenticator, Microsoft Authenticator or similar) for the second step.",
      "",
      "If you didn't expect this, ignore this email: nothing happens until the link is used.",
      "",
      "NEIKart, Churachandpur",
    ].join("\n"),
  );
}

async function issueInvite(tx: Tx, inviteId: string | null, fields: { email: string; phone: string | null; name: string; roles: StaffRole[] }, by: string) {
  const token = randomBytes(32).toString("base64url");
  const hash = tokenHash(token);
  const row = inviteId
    ? await tx.execute<InviteDb>(sql`
        update staff_invites set token_hash = ${hash}, expires_at = now() + make_interval(hours => ${INVITE_HOURS}), invited_by = ${by}
        where id = ${inviteId} returning *`)
    : await tx.execute<InviteDb>(sql`
        insert into staff_invites (email, phone, name, roles, token_hash, invited_by, expires_at)
        values (${fields.email}, ${fields.phone}, ${fields.name}, ${fields.roles.join(",")}, ${hash}, ${by}, now() + make_interval(hours => ${INVITE_HOURS}))
        returning *`);
  return { row: row.rows[0]!, link: adminLink(`/invite?token=${token}`) };
}

const invite = os.admin.staff.invite.use(requireStaff("staff.manage")).use(recentSecondStep).handler(async ({ input, context }) => {
  const email = input.email.trim().toLowerCase();
  if (isOwnerEmail(email)) throw conflict("That's the owner's account. It already has full access.");
  const phone = input.phone ? normalizeIndianMobile(input.phone) : null;
  if (input.phone && !phone) throw badRequest("Enter a 10-digit Indian mobile number.");
  const result = await context.db.transaction(async (tx) => {
    const existing = await tx.execute<{ role: string; banned: boolean }>(sql`select role, banned from users where lower(email) = ${email} limit 1`);
    const u = existing.rows[0];
    if (u && staffRolesOf(u.role).length && !u.banned)
      throw conflict("This person is already on the staff. Change their roles instead.");
    const open = await tx.execute(sql`
      select 1 from staff_invites where lower(email) = ${email} and accepted_at is null and revoked_at is null and expires_at > now() limit 1`);
    if (open.rows[0]) throw conflict("This person already has an invitation waiting. Send it again from the list instead.");
    const { row, link } = await issueInvite(tx, null, { email, phone, name: input.name, roles: input.roles }, context.user.id);
    await audit(tx, context, {
      action: "staff.invite",
      entityType: "staff_invite",
      entityId: row.id,
      after: { email, phone, name: input.name, roles: input.roles },
    });
    return { row, link };
  });
  const by = (await context.db.execute<{ name: string }>(sql`select name from users where id = ${context.user.id}`)).rows[0]?.name || "The NEIKart owner";
  await sendInviteEmail(email, input.name, input.roles, result.link, by).catch((e: unknown) =>
    console.error("[staff] invitation email failed", { inviteId: result.row.id, error: e instanceof Error ? e.message : String(e) }),
  );
  return { invite: toInvite({ ...result.row, invited_name: by }), devLink: isProd ? null : result.link };
});

const resendInvite = os.admin.staff.resendInvite.use(requireStaff("staff.manage")).handler(async ({ input, context }) => {
  const result = await context.db.transaction(async (tx) => {
    const r = await tx.execute<InviteDb>(sql`select * from staff_invites where id = ${input.id} for update`);
    const inv = r.rows[0];
    if (!inv) throw notFound("Invitation");
    if (inv.accepted_at) throw conflict("This invitation was already accepted.");
    if (inv.revoked_at) throw conflict("This invitation was cancelled. Invite the person again.");
    const roles = staffRolesOf(inv.roles);
    const out = await issueInvite(tx, inv.id, { email: inv.email, phone: inv.phone, name: inv.name ?? "", roles }, context.user.id);
    await audit(tx, context, { action: "staff.invite_resend", entityType: "staff_invite", entityId: inv.id, after: { email: inv.email } });
    return { ...out, roles };
  });
  const by = (await context.db.execute<{ name: string }>(sql`select name from users where id = ${context.user.id}`)).rows[0]?.name || "The NEIKart owner";
  await sendInviteEmail(result.row.email, result.row.name ?? "there", result.roles, result.link, by).catch((e: unknown) =>
    console.error("[staff] invitation email failed", { inviteId: result.row.id, error: e instanceof Error ? e.message : String(e) }),
  );
  return { invite: toInvite({ ...result.row, invited_name: by }), devLink: isProd ? null : result.link };
});

const revokeInvite = os.admin.staff.revokeInvite.use(requireStaff("staff.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const r = await tx.execute<InviteDb>(sql`
      update staff_invites set revoked_at = now(), revoked_by = ${context.user.id}
      where id = ${input.id} and accepted_at is null and revoked_at is null returning *`);
    const inv = r.rows[0];
    if (!inv) throw conflict("This invitation can't be cancelled: it was already used or cancelled.");
    await audit(tx, context, { action: "staff.invite_revoke", entityType: "staff_invite", entityId: inv.id, reason: input.reason });
    return toInvite(inv);
  }),
);

// Changing access ----------------------------------------------------------------------------------------------

const setRoles = os.admin.staff.setRoles.use(requireStaff("staff.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const { row, out } = await member(tx, input.id, context.user.id);
    guard(out, "roles");
    if (out.roles.includes("superadmin") && !input.roles.includes("superadmin")) await assertAnotherOwner(tx, row.id);
    const role = withStaffRoles(row.role, input.roles);
    await tx.execute(sql`update users set role = ${role}, updated_at = now() where id = ${row.id}`);
    // Fewer powers take effect at once: requireStaff reads the role on every call.
    await audit(tx, context, {
      action: "staff.roles",
      entityType: "user",
      entityId: row.id,
      before: { roles: out.roles },
      after: { roles: input.roles },
      reason: input.reason,
    });
    return (await member(tx, row.id, context.user.id)).out;
  }),
);

const deactivate = os.admin.staff.deactivate.use(requireStaff("staff.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const { row, out } = await member(tx, input.id, context.user.id);
    guard(out, "deactivate");
    if (out.status === "deactivated") throw conflict("This person is already deactivated.");
    if (input.confirmName.trim() !== out.name.trim())
      throw badRequest(`Type the person's name exactly as shown (${out.name}) to confirm.`);
    if (out.roles.includes("superadmin")) await assertAnotherOwner(tx, row.id);
    await tx.execute(sql`
      update users set banned = true, ban_reason = ${`Staff access ended: ${input.reason}`.slice(0, 500)}, updated_at = now() where id = ${row.id}`);
    const ended = await tx.execute(sql`delete from sessions where user_id = ${row.id} returning id`);
    await audit(tx, context, {
      action: "staff.deactivate",
      entityType: "user",
      entityId: row.id,
      before: { status: "active" },
      after: { status: "deactivated", sessionsEnded: ended.rows.length },
      reason: input.reason,
    });
    return (await member(tx, row.id, context.user.id)).out;
  }),
);

const reactivate = os.admin.staff.reactivate.use(requireStaff("staff.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const { row, out } = await member(tx, input.id, context.user.id);
    guard(out, "deactivate");
    if (out.status === "active") throw conflict("This person is already active.");
    await tx.execute(sql`update users set banned = false, ban_reason = null, ban_expires = null, updated_at = now() where id = ${row.id}`);
    await audit(tx, context, {
      action: "staff.reactivate",
      entityType: "user",
      entityId: row.id,
      before: { status: "deactivated" },
      after: { status: "active" },
      reason: input.reason,
    });
    return (await member(tx, row.id, context.user.id)).out;
  }),
);

const revokeSession = os.admin.staff.revokeSession.use(requireStaff("staff.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const { out } = await member(tx, input.id, context.user.id);
    guard(out, "sessions");
    if (input.sessionId === context.session?.session.id)
      throw badRequest("That's the session you're using now. Use Sign out instead.");
    const r = await tx.execute<{ ip_address: string | null }>(sql`
      delete from sessions where id = ${input.sessionId} and user_id = ${input.id} returning ip_address`);
    if (!r.rows[0]) throw notFound("Session");
    await audit(tx, context, {
      action: "staff.session_revoke",
      entityType: "user",
      entityId: input.id,
      after: { sessionId: input.sessionId, ip: r.rows[0].ip_address },
    });
    return { ok: true as const };
  }),
);

const revokeAllSessions = os.admin.staff.revokeAllSessions.use(requireStaff("staff.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const { out } = await member(tx, input.id, context.user.id);
    guard(out, "sessions");
    const current = context.session?.session.id ?? "00000000-0000-0000-0000-000000000000";
    const r = await tx.execute(sql`delete from sessions where user_id = ${input.id} and id <> ${current} returning id`);
    await audit(tx, context, {
      action: "staff.sessions_revoke_all",
      entityType: "user",
      entityId: input.id,
      after: { ended: r.rows.length },
      reason: input.reason,
    });
    return { ended: r.rows.length };
  }),
);

const resetMfaProc = os.admin.staff.resetMfa.use(requireStaff("staff.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const { row, out } = await member(tx, input.id, context.user.id);
    guard(out, "reset");
    // The authenticator, backup codes and passkeys all go (mfa.ts resetMfa), and every session ends.
    const passkeys = await clearMfa(tx, row.id);
    await audit(tx, context, {
      action: "staff.mfa_reset",
      entityType: "user",
      entityId: row.id,
      before: { mfaEnabled: out.mfaEnabled, passkeys },
      after: { mfaEnabled: false, passkeys: 0 },
      reason: input.reason,
    });
    return (await member(tx, row.id, context.user.id)).out;
  }),
);

export const adminStaffRouter = {
  staff: {
    list,
    directory,
    detail,
    invite,
    resendInvite,
    revokeInvite,
    setRoles,
    deactivate,
    reactivate,
    revokeSession,
    revokeAllSessions,
    resetMfa: resetMfaProc,
  },
};

// The invitation page (public, by token) ------------------------------------------------------------------------

async function findInvite(database: Exec, token: string) {
  if (!/^[A-Za-z0-9_-]{30,80}$/.test(token)) return null;
  const r = await database.execute<InviteDb>(sql`select * from staff_invites where token_hash = ${tokenHash(token)} limit 1`);
  return r.rows[0] ?? null;
}

const GONE: Record<Exclude<StaffInviteRow["status"], "pending">, string> = {
  accepted: "This invitation was already used. Sign in with your email and password.",
  expired: "This invitation has expired. Ask the owner to send it again.",
  revoked: "This invitation was cancelled. Ask the owner if you still need access.",
};

/** GET /admin/auth/invite?token=… — what the invitation is for, so the page can greet the person. */
export async function staffInvitePreviewRoute(c: HonoContext): Promise<Response> {
  const inv = await findInvite(defaultDb, c.req.query("token") ?? "");
  if (!inv) return c.json({ message: "This invitation link isn't valid. Check you opened the whole link." }, 404);
  const out: StaffInvitePreview = {
    email: inv.email,
    name: inv.name,
    roles: staffRolesOf(inv.roles),
    status: inviteStatus(inv),
    expiresAt: iso(inv.expires_at),
  };
  return c.json(out, 200, { "cache-control": "no-store" });
}

/** POST /admin/auth/invite/accept { token, password, name? } — sets the password and gives the roles. Single use. */
export async function acceptStaffInviteRoute(c: HonoContext): Promise<Response> {
  const b = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const token = typeof b.token === "string" ? b.token : "";
  const password = typeof b.password === "string" ? b.password : "";
  const name = typeof b.name === "string" ? b.name.trim().slice(0, 80) : "";
  if (password.length < 12 || password.length > 128)
    return c.json({ message: "Choose a password of at least 12 characters." }, 400);
  const result = await acceptStaffInvite(defaultDb, {
    token,
    password,
    name,
    ip: requestIp(c),
    requestId: c.req.header("x-request-id") ?? randomUUID(),
  });
  if ("error" in result) return c.json({ message: result.error }, result.status);
  return c.json({ ok: true, email: result.email }, 200, { "cache-control": "no-store" });
}

export async function acceptStaffInvite(
  database: Db,
  input: { token: string; password: string; name: string; ip: string | null; requestId: string },
): Promise<{ email: string; userId: string } | { error: string; status: 400 | 404 | 409 | 410 }> {
  const hash = await hashPassword(input.password);
  return database.transaction(async (tx) => {
    const found = await findInvite(tx, input.token);
    if (!found) return { error: "This invitation link isn't valid. Check you opened the whole link.", status: 404 as const };
    // Lock the row: two tabs pressing "Create account" can't both use it.
    const inv = (await tx.execute<InviteDb>(sql`select * from staff_invites where id = ${found.id} for update`)).rows[0]!;
    const status = inviteStatus(inv);
    if (status !== "pending") return { error: GONE[status], status: 410 as const };
    const email = inv.email.toLowerCase();
    if (email.split("@")[0] && input.password.toLowerCase().includes(email.split("@")[0]!.toLowerCase()))
      return { error: "Your password can't contain your email name. Choose something harder to guess.", status: 400 as const };
    const roles = staffRolesOf(inv.roles);
    const existing = (
      await tx.execute<{ id: string; role: string; banned: boolean; phone_number: string | null }>(sql`
        select id, role, banned, phone_number from users where lower(email) = ${email} limit 1 for update`)
    ).rows[0];
    if (existing?.banned)
      return { error: "This account is blocked. Ask the owner to reactivate it instead.", status: 409 as const };
    if (existing && hasRole(existing.role, "admin") && isOwnerEmail(email))
      return { error: "This is the owner's account.", status: 409 as const };
    let userId: string;
    const phoneFree = inv.phone
      ? !(await tx.execute(sql`select 1 from users where phone_number = ${inv.phone} limit 1`)).rows[0]
      : false;
    if (existing) {
      userId = existing.id;
      const merged = withStaffRoles(existing.role, [...new Set([...staffRolesOf(existing.role), ...roles])]);
      await tx.execute(sql`
        update users set role = ${merged}, email_verified = true,
          name = case when coalesce(name, '') = '' then ${input.name || inv.name || ""} else name end,
          phone_number = case when phone_number is null and ${phoneFree} then ${inv.phone} else phone_number end,
          updated_at = now()
        where id = ${userId}`);
    } else {
      const ins = await tx.execute<{ id: string }>(sql`
        insert into users (name, email, email_verified, role, phone_number)
        values (${input.name || inv.name || ""}, ${email}, true, ${roles.join(",")}, ${phoneFree ? inv.phone : null})
        returning id`);
      userId = ins.rows[0]!.id;
    }
    const acc = await tx.execute(sql`
      update auth_accounts set password = ${hash}, updated_at = now() where user_id = ${userId} and provider_id = 'credential' returning id`);
    if (!acc.rows[0])
      await tx.execute(sql`
        insert into auth_accounts (account_id, provider_id, user_id, password) values (${userId}, 'credential', ${userId}, ${hash})`);
    // A new password ends any session that existed before, and the first sign-in sets up the authenticator.
    await tx.execute(sql`delete from sessions where user_id = ${userId}`);
    await tx.execute(sql`update staff_invites set accepted_at = now(), accepted_by = ${userId} where id = ${inv.id}`);
    const role = (await tx.execute<{ role: string }>(sql`select role from users where id = ${userId}`)).rows[0]!.role;
    await audit(tx, { user: { id: userId }, adminRole: role, ip: input.ip, requestId: input.requestId }, {
      action: "staff.invite_accept",
      entityType: "user",
      entityId: userId,
      after: { inviteId: inv.id, roles },
    });
    return { email, userId };
  });
}

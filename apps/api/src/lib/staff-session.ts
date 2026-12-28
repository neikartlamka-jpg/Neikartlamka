import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import { canAny, isStaff, type AdminPermission } from "@toumun/auth";
import type { Db } from "../db";

/**
 * The one staff-session check, shared by requireStaff (orpc.ts) and the staff branches of the plain HTTP routes
 * (KYC files, proof and return photos, exports, invoices, KYC upload for a seller). Everything is read from the
 * database, never from the session cookie cache: the role and block, the admin session limits (15 minutes idle,
 * 12 hours from sign-in) and the second step (sessions.mfa_at). Default deny.
 */

/** Admin sessions (phase1plan.md "Long sessions"): end after 15 minutes without activity, and 12 hours after sign-in. */
export const ADMIN_IDLE_MS = 15 * 60_000;
export const ADMIN_ABSOLUTE_MS = 12 * 60 * 60_000;

const NO_ACCESS = "Only NEIKart staff can open this.";
export const NOT_ALLOWED = "Your role doesn't allow this. Ask the owner if you need access.";

/**
 * Staff sessions must have passed the second step (authenticator app or backup code; modules/admin/mfa.ts sets
 * sessions.mfa_at). Without it: `data.mfa = "setup"` when the person has no authenticator yet (first sign-in: the
 * admin panel opens the set-up), or `"verify"` (e.g. a phone-code session from the shop site: sign in to the admin
 * panel with the password and the code).
 */
const MFA_SETUP = "Set up your authenticator app to finish signing in.";
const MFA_VERIFY = "Sign in to the admin panel with your password and the code from your authenticator app.";

export async function enforceAdminSessionLimits(db: Db, sessionId: string, twoFactorEnabled: boolean | null) {
  const r = await db.execute<{ created_at: Date; updated_at: Date; mfa_at: Date | null }>(
    sql`select created_at, updated_at, mfa_at from sessions where id = ${sessionId}`,
  );
  const row = r.rows[0];
  const now = Date.now();
  const lastSeen = row ? new Date(row.updated_at).getTime() : 0;
  if (!row || now - new Date(row.created_at).getTime() > ADMIN_ABSOLUTE_MS || now - lastSeen > ADMIN_IDLE_MS) {
    await db.execute(sql`delete from sessions where id = ${sessionId}`);
    throw new ORPCError("UNAUTHORIZED", {
      message: "For your security you were signed out after a while without activity. Please sign in again.",
    });
  }
  if (!row.mfa_at)
    throw new ORPCError("UNAUTHORIZED", {
      message: twoFactorEnabled ? MFA_VERIFY : MFA_SETUP,
      data: { mfa: twoFactorEnabled ? "verify" : "setup" },
    });
  // Activity marker, written at most once a minute.
  if (now - lastSeen > 60_000) await db.execute(sql`update sessions set updated_at = now() where id = ${sessionId}`);
}

/**
 * Checks a signed-in person is staff with a live, second-step-verified admin session and (when given) one of the
 * permissions. Throws ORPCError UNAUTHORIZED / FORBIDDEN. Returns the raw users.role.
 */
export async function checkStaffSession(
  db: Db,
  session: { userId: string; sessionId: string },
  permission?: AdminPermission | readonly AdminPermission[],
): Promise<{ role: string }> {
  const r = await db.execute<{ role: string; banned: boolean; two_factor_enabled: boolean | null }>(
    sql`select role, banned, two_factor_enabled from users where id = ${session.userId}`,
  );
  const u = r.rows[0];
  if (!u || u.banned || !isStaff(u.role)) throw new ORPCError("FORBIDDEN", { message: NO_ACCESS });
  await enforceAdminSessionLimits(db, session.sessionId, u.two_factor_enabled);
  const wanted = permission === undefined ? [] : typeof permission === "string" ? [permission] : permission;
  if (wanted.length && !canAny(u.role, wanted)) throw new ORPCError("FORBIDDEN", { message: NOT_ALLOWED });
  return { role: u.role };
}

/**
 * Step-up for the most sensitive staff actions (phase3plan.md section 3: adding staff, bulk exports, payouts): the
 * second step must have been passed in the last 5 minutes. Otherwise FORBIDDEN with `data.reconfirm`, which the
 * admin panel answers by asking for a fresh authenticator code (POST /admin/auth/reconfirm) and trying again.
 */
export const RECONFIRM_MS = 5 * 60_000;
export const RECONFIRM_MESSAGE = "For your security, confirm it's you with a fresh code from your authenticator app.";

export async function requireRecentSecondStep(db: Db, sessionId: string, maxAgeMs = RECONFIRM_MS) {
  const r = await db.execute<{ fresh: boolean }>(sql`
    select coalesce(mfa_at > now() - make_interval(secs => ${maxAgeMs / 1000}), false) as fresh from sessions where id = ${sessionId}`);
  if (!r.rows[0]?.fresh)
    throw new ORPCError("FORBIDDEN", { message: RECONFIRM_MESSAGE, data: { reconfirm: true } });
}

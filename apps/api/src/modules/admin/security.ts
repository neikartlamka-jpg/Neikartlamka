import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import { symmetricDecrypt } from "better-auth/crypto";
import type { AdminSecurityStatus } from "@toumun/contracts";
import { auth } from "../../auth";
import { sendEmail } from "../../lib/notify";
import { isPlaceholderEmail } from "../../lib/pii";
import { badRequest, os, requireStaff } from "../../orpc";
import { audit } from "./audit";
import { adminFailureStore } from "./password-sign-in";
import { listStaffPasskeys, staffPasskeyProcedures } from "./staff-passkeys";

/**
 * The signed-in staff member's own security (user menu → Security, phase2plan.md 4.16): see the authenticator status
 * and how many backup codes are left, and make a fresh set of 10 backup codes.
 *
 * New codes need the password (checked by Better Auth's generateBackupCodes, which also replaces the stored codes,
 * so the old ones stop working in the same write) and a current authenticator code (checked by Better Auth's
 * verifyTOTP against this session; with a session it never swaps the session or touches the sign-in lockout).
 * Wrong tries count towards the admin sign-in lockout (5 per 15 minutes, per person and per address), so this
 * can't be used to guess a password. Codes are returned once and never logged; the change is audited and the
 * person is emailed.
 */

const ACTION = "staff.mfa_backup_codes_regenerated";
const LOCKED = "Too many wrong tries. Wait 15 minutes and try again.";
const BAD_CODE = "That code didn't work. Use the newest 6-digit code from your authenticator app.";
const BAD_PASSWORD = "Password is incorrect.";

type AuthError = { status?: number; body?: { code?: string; message?: string } };

/** Unused backup codes for this person, or null when they can't be read (e.g. no authenticator). */
async function backupCodesLeft(encrypted: string | null): Promise<number | null> {
  if (!encrypted) return null;
  try {
    const ctx = await auth.$context;
    const json = await symmetricDecrypt({
      key: ctx.secretConfig as Parameters<typeof symmetricDecrypt>[0]["key"],
      data: encrypted,
    });
    const codes = JSON.parse(json) as unknown;
    return Array.isArray(codes) ? codes.length : null;
  } catch {
    return null;
  }
}

const status = os.admin.security.status
  .use(requireStaff())
  .handler(async ({ context }): Promise<AdminSecurityStatus> => {
    const { db, user } = context;
    const sessionId = context.session?.session.id ?? null;
    const r = await db.execute<{
      email: string | null;
      two_factor_enabled: boolean | null;
      backup_codes: string | null;
      issued_at: Date | null;
      session_started: Date | null;
    }>(sql`
    select u.email, u.two_factor_enabled, tf.backup_codes,
      (select max(a.created_at) from audit_logs a where a.actor_id = u.id and a.entity_id = u.id::text
        and a.action in ('staff.mfa_enabled', ${ACTION})) as issued_at,
      (select s.created_at from sessions s where s.id = ${sessionId}) as session_started
    from users u left join two_factors tf on tf.user_id = u.id where u.id = ${user.id}`);
    const row = r.rows[0];
    return {
      email: row?.email && !isPlaceholderEmail(row.email) ? row.email : null,
      mfaEnabled: Boolean(row?.two_factor_enabled),
      backupCodesLeft: await backupCodesLeft(row?.backup_codes ?? null),
      backupCodesIssuedAt: row?.issued_at ? new Date(row.issued_at).toISOString() : null,
      sessionStartedAt: row?.session_started ? new Date(row.session_started).toISOString() : null,
      passkeys: await listStaffPasskeys(db, user.id),
    };
  });

const regenerateBackupCodes = os.admin.security.regenerateBackupCodes
  .use(requireStaff())
  .handler(async ({ input, context }) => {
    const { db, user } = context;
    const store = adminFailureStore();
    const keys = [`ip:${context.ip ?? "unknown"}`, `mfa:${user.id}`];
    if ((await store.lockedFor(keys)) > 0)
      throw new ORPCError("TOO_MANY_REQUESTS", { message: LOCKED });

    const u = await db.execute<{ two_factor_enabled: boolean | null }>(
      sql`select two_factor_enabled from users where id = ${user.id}`,
    );
    if (!u.rows[0]?.two_factor_enabled) throw badRequest("Set up your authenticator app first.");

    const totp = await auth.api
      .verifyTOTP({ body: { code: input.code }, headers: context.headers })
      .then(() => null)
      .catch((e: unknown) => e as AuthError);
    if (totp) {
      await store.fail(keys);
      console.warn("[admin-security] wrong authenticator code for new backup codes", {
        userId: user.id,
      });
      throw badRequest(BAD_CODE);
    }

    const made = await auth.api
      .generateBackupCodes({ body: { password: input.password }, headers: context.headers })
      .catch((e: unknown) => e as AuthError);
    if (!made || !("backupCodes" in made) || !Array.isArray(made.backupCodes)) {
      const why = (made as AuthError | undefined)?.body?.code ?? "";
      if (why === "INVALID_PASSWORD" || why === "CREDENTIAL_ACCOUNT_NOT_FOUND") {
        await store.fail(keys);
        console.warn("[admin-security] wrong password for new backup codes", { userId: user.id });
        throw badRequest(BAD_PASSWORD);
      }
      console.error("[admin-security] backup codes not made", { userId: user.id, why });
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: "Couldn't make new codes. Your old codes still work. Try again.",
      });
    }

    const issuedAt = new Date().toISOString();
    await audit(db, context, {
      action: ACTION,
      entityType: "user",
      entityId: user.id,
      after: { backupCodes: made.backupCodes.length, oldCodes: "no longer work" },
    });

    const e = await db.execute<{ email: string | null }>(
      sql`select email from users where id = ${user.id}`,
    );
    const to = e.rows[0]?.email;
    if (to && !isPlaceholderEmail(to)) {
      try {
        await sendEmail(
          to,
          "Your NEIKart admin backup codes were changed",
          [
            "New backup codes were just made for your NEIKart admin account, and your old codes no longer work.",
            "",
            "If this wasn't you, tell the owner straight away so they can reset your authenticator and end your sessions.",
          ].join("\n"),
        );
      } catch (err) {
        console.error("backup codes email failed", err instanceof Error ? err.message : err);
      }
    }
    return { backupCodes: made.backupCodes, issuedAt };
  });

// Passkeys as the second step (add, remove): modules/admin/staff-passkeys.ts.
export const adminSecurityRouter = { security: { status, regenerateBackupCodes, ...staffPasskeyProcedures } };

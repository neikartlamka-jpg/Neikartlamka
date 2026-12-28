import { ORPCError } from "@orpc/server";
import type { Context as HonoContext } from "hono";
import type { AdminPermission } from "@toumun/auth";
import { auth } from "../auth";
import type { Db } from "../db";
import { checkStaffSession } from "./staff-session";

/** Staff checks for the plain HTTP routes (files, photos, exports, invoices): the same check as requireStaff (orpc.ts). */

/** The request's session read from the database (cookie cache off, so a revoked session stops at once). */
export async function freshSession(c: HonoContext) {
  return auth.api.getSession({ headers: c.req.raw.headers, query: { disableCookieCache: true } }).catch(() => null);
}

export type StaffHttp =
  | { ok: true; userId: string; sessionId: string; role: string }
  | { ok: false; status: 401 | 403; message: string };

/**
 * For plain HTTP routes: the same check as requireStaff. `{ ok: false }` carries the status and message to answer
 * with (401: sign in again / second step missing; 403: not staff or not allowed).
 */
export async function staffHttpSession(
  c: HonoContext,
  db: Db,
  permission?: AdminPermission | readonly AdminPermission[],
  session?: Awaited<ReturnType<typeof freshSession>>,
): Promise<StaffHttp> {
  const s = session === undefined ? await freshSession(c) : session;
  if (!s) return { ok: false, status: 401, message: "Please sign in again." };
  try {
    const { role } = await checkStaffSession(db, { userId: s.user.id, sessionId: s.session.id }, permission);
    return { ok: true, userId: s.user.id, sessionId: s.session.id, role };
  } catch (e) {
    if (e instanceof ORPCError)
      return { ok: false, status: e.code === "UNAUTHORIZED" ? 401 : 403, message: e.message };
    throw e;
  }
}

import { implement, ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import { withSellerScope } from "@toumun/db";
import { can, hasRole, permissionsOf, type AdminPermission } from "@toumun/auth";
import type { AuthSession } from "@toumun/auth/server";
import {
  contract,
  sellerCan as roleCan,
  type SellerPermission,
  type SellerRole,
} from "@toumun/contracts";
import { rateLimitMessage, takeRateLimit } from "./lib/rate-limit";
import { checkStaffSession, NOT_ALLOWED, requireRecentSecondStep } from "./lib/staff-session";
import { acceptStaffInvites } from "./modules/seller/staff-invites";
import type { Db } from "./db";

export interface Context {
  db: Db;
  requestId: string;
  ip: string | null;
  headers: Headers;
  /** Resolved once per request from the session cookie (or bearer token in the apps). */
  session: AuthSession | null;
  /** Extra response headers (e.g. Retry-After), copied onto the HTTP response by app.ts. */
  resHeaders?: Headers;
}

export const os = implement(contract).$context<Context>();

export const notFound = (what: string) =>
  new ORPCError("NOT_FOUND", { message: `${what} not found.` });
export const badRequest = (message: string) => new ORPCError("BAD_REQUEST", { message });
export const conflict = (message: string) => new ORPCError("CONFLICT", { message });

/**
 * The platform's own store (sellers.is_platform_owned, phase2plan.md 4.18) is run by staff from the admin panel
 * (modules/admin/own-store.ts, admin procedures). Nobody opens the seller website or app for it.
 */
export const PLATFORM_STORE_MESSAGE = "The NEIKart store is managed from the admin panel.";

/**
 * The rate-limit bucket every procedure goes through (applied to the whole router in router.ts, before input
 * parsing): per user id, or per client address for guests (lib/rate-limit.ts). Over the limit → 429 with
 * Retry-After and a plain message.
 */
export const rateLimit = os.middleware(async ({ context, path, next }) => {
  const wait = await takeRateLimit({
    path: path.join("."),
    userId: context.session?.user.id ?? null,
    ip: context.ip,
  });
  if (wait > 0) {
    context.resHeaders?.set("retry-after", String(wait));
    throw new ORPCError("TOO_MANY_REQUESTS", {
      message: rateLimitMessage(wait),
      data: { retryAfter: wait },
    });
  }
  return next();
});

/** Signed-in customers only. Adds `user` to the context. */
export const requireUser = os.middleware(async ({ context, next }) => {
  const s = context.session;
  if (!s) throw new ORPCError("UNAUTHORIZED", { message: "Please sign in to continue." });
  if (s.user.banned)
    throw new ORPCError("FORBIDDEN", {
      message: "This account is blocked. Please contact support.",
    });
  return next({ context: { user: s.user } });
});

/**
 * The shop this person works at and their role in it, checked against the database on every call (so removing a
 * member takes effect on their next request). Pending staff invites for their verified phone or email are accepted here.
 */
async function sellerMembership(context: Context, permission: SellerPermission | null) {
  const s = context.session;
  if (!s) throw new ORPCError("UNAUTHORIZED", { message: "Please sign in to continue." });
  if (s.user.banned)
    throw new ORPCError("FORBIDDEN", {
      message: "This account is blocked. Please contact support.",
    });
  const find = () =>
    context.db.execute<{
      seller_id: string;
      store_id: string;
      status: string;
      role: SellerRole;
      is_platform_owned: boolean;
    }>(sql`
      select se.id as seller_id, st.id as store_id, se.status, m.role, se.is_platform_owned from seller_members m
      join sellers se on se.id = m.seller_id
      join stores st on st.seller_id = se.id and st.deleted_at is null
      where m.user_id = ${s.user.id} order by se.is_platform_owned, (m.role = 'owner') desc, st.created_at limit 1`);
  let row = (await find()).rows[0];
  if (
    !row &&
    (await acceptStaffInvites(context.db, s.user.id, {
      ip: context.ip,
      requestId: context.requestId,
    }))
  )
    row = (await find()).rows[0];
  if (!row)
    throw new ORPCError("FORBIDDEN", { message: "This account isn't linked to a shop yet." });
  if (row.is_platform_owned) throw new ORPCError("FORBIDDEN", { message: PLATFORM_STORE_MESSAGE });
  if (row.status !== "active" && row.status !== "suspended")
    throw new ORPCError("FORBIDDEN", {
      message: "This shop isn't live yet. Finish setting it up first.",
    });
  if (row.status === "suspended")
    throw new ORPCError("FORBIDDEN", {
      message: "This shop is suspended. Please contact seller support.",
    });
  if (permission && !roleCan(row.role, permission))
    throw new ORPCError("FORBIDDEN", {
      message: "Your role in this shop can't open this. Ask the shop owner.",
    });
  return { user: s.user, sellerId: row.seller_id, storeId: row.store_id, sellerRole: row.role };
}

/**
 * Any shop owner or staff member. Adds `user`, `sellerId`, `storeId` and `sellerRole`, and swaps `db` for a handle
 * Postgres limits to this shop's rows (row-level security, packages/db/src/scope.ts), so a query that forgets its
 * shop filter still can't see or change another shop's data.
 */
export const requireSeller = os.middleware(async ({ context, next }) => {
  const member = await sellerMembership(context, null);
  const run = (db: Db) => next({ context: { ...member, db } });
  return withSellerScope(context.db, member.sellerId, run);
});

/** A shop member whose role allows `permission` (packages/contracts/src/staff.ts ROLE_PERMISSIONS). Same scoping. */
export const sellerCan = (permission: SellerPermission) =>
  os.middleware(async ({ context, next }) => {
    const member = await sellerMembership(context, permission);
    const run = (db: Db) => next({ context: { ...member, db } });
    return withSellerScope(context.db, member.sellerId, run);
  });

/** Delivery riders (and admins covering a shift). */
export const requireRider = os.middleware(async ({ context, next }) => {
  const s = context.session;
  if (!s) throw new ORPCError("UNAUTHORIZED", { message: "Please sign in to continue." });
  const r = await context.db.execute<{ role: string; banned: boolean }>(
    sql`select role, banned from users where id = ${s.user.id}`,
  );
  const u = r.rows[0];
  if (!u || u.banned || !hasRole(u.role, "rider", "admin"))
    throw new ORPCError("FORBIDDEN", { message: "Only riders can open deliveries." });
  return next({ context: { user: s.user } });
});

/**
 * NEIKart staff (support, finance, catalog, admin, superadmin), checked against the database on every call so a
 * role change or a block takes effect on the next request. Then the admin session limits, then the permission
 * (packages/auth/src/permissions.ts, phase2plan.md section 3; default deny). Adds `user`, `adminRole` (the raw
 * users.role, written to the audit log) and `permissions` (everything this person may do).
 *
 * `permission` may be a list: any one of them is enough. Omit it for things every staff member may use
 * (their own saved views, the bell, global search, which then filters by permission itself).
 */
export const requireStaff = (permission?: AdminPermission | readonly AdminPermission[]) =>
  os.middleware(async ({ context, next }) => next({ context: await staffContext(context, permission) }));

async function staffContext(context: Context, permission?: AdminPermission | readonly AdminPermission[]) {
  const s = context.session;
  if (!s) throw new ORPCError("UNAUTHORIZED", { message: "Please sign in to continue." });
  // Role, block, session limits and the second step, all from the database (lib/staff-session.ts, shared with the HTTP routes).
  const { role } = await checkStaffSession(context.db, { userId: s.user.id, sessionId: s.session.id }, permission);
  return { user: s.user, adminRole: role, permissions: permissionsOf(role) };
}

/**
 * After requireStaff, for the actions that need a fresh second step (lib/staff-session.ts requireRecentSecondStep):
 * inviting staff, bulk exports, approving and sending payout runs.
 */
export const recentSecondStep = os.middleware(async ({ context, next }) => {
  if (!context.session) throw new ORPCError("UNAUTHORIZED", { message: "Please sign in to continue." });
  await requireRecentSecondStep(context.db, context.session.session.id);
  return next();
});

/** Throws FORBIDDEN unless the signed-in staff member (from requireStaff) may do `permission`. For checks inside a handler. */
export function assertCan(ctx: { adminRole: string }, permission: AdminPermission, message = NOT_ALLOWED) {
  if (!can(ctx.adminRole, permission)) throw new ORPCError("FORBIDDEN", { message });
}

/**
 * The older admin-only gate (admin or superadmin role). Every admin procedure now uses requireStaff(permission);
 * this stays for code that genuinely needs the admin role itself.
 */
export const requireAdmin = os.middleware(async ({ context, next }) => {
  const staff = await staffContext(context);
  if (!hasRole(staff.adminRole, "admin"))
    throw new ORPCError("FORBIDDEN", { message: "Only NEIKart admins can open this." });
  return next({ context: staff });
});

export { ADMIN_ABSOLUTE_MS, ADMIN_IDLE_MS } from "./lib/staff-session";

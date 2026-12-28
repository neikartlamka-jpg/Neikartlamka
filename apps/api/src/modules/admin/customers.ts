/**
 * Customers (phase2plan.md 4.6): one customer's whole picture, account actions and DPDP data requests.
 *
 * Personal data leaves the API masked; full values come from admin.reveal (pii.reveal, audited). Every change is
 * audited with its reason. Blocking or erasing needs the customer's name typed back (the UI's typed confirmation,
 * checked here too). Deletion anonymises the account and keeps what the law needs: orders, invoices, payments,
 * refunds, the ledger and the audit log (privacy notice: "Order and tax records: 8 years").
 */
import { sql } from "drizzle-orm";
import { z } from "zod";
import { rolesOf } from "@toumun/auth";
import {
  DATA_REQUEST_STATUSES,
  type AdminCustomerDetail,
  type AdminDataRequestRow,
  type DataRequestStatus,
} from "@toumun/contracts";
import { DEFAULT_COD_SETTINGS } from "@toumun/domain";
import type { Db, Tx } from "../../db";
import { env } from "../../env";
import { openDataRequest } from "../../lib/data-requests";
import { createExport, registerExport } from "../../lib/exports";
import { sendEmail } from "../../lib/notify";
import { isPlaceholderEmail, maskEmail, maskPhone, maskTail } from "../../lib/pii";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import { deviceLabel, EXPORT_TABLES } from "../account/security";
import { DELETION_SUBJECT } from "../account/support-desk";
import { audit, history, iso, isoOrNull, num, type AdminActor } from "./audit";
import { COUNTS_AS_SALE } from "./overview";

type Exec = Db | Tx;

const STAFF_OR_SELLER = new Set(["seller", "rider", "support", "finance", "catalog", "admin", "superadmin"]);
const ACTIVE_ORDER = sql`('payment_pending','confirmed','accepted','packed','ready_for_pickup','out_for_delivery','delivery_failed')`;
const ERASED_NAME = "Deleted customer";

/** What staff type to confirm a block or an erasure: the name, or BLOCK when the account has none. */
export const confirmWordFor = (name: string | null | undefined) => {
  const n = (name ?? "").trim();
  return n.length >= 2 && n !== ERASED_NAME ? n : "BLOCK";
};
const sameWord = (a: string | undefined, b: string) => (a ?? "").trim().toLowerCase() === b.trim().toLowerCase();

const realEmail = (e: string | null | undefined) => (e && !isPlaceholderEmail(e) ? e : null);

type UserRow = {
  id: string;
  name: string;
  email: string;
  email_verified: boolean;
  phone_number: string | null;
  phone_number_verified: boolean;
  role: string;
  banned: boolean;
  ban_reason: string | null;
  cod_blocked: boolean;
  cod_block_reason: string | null;
  is_test_user: boolean;
  locale: string;
  created_at: Date;
};

async function loadUser(db: Exec, id: string, lock = false): Promise<UserRow> {
  const r = await db.execute<UserRow>(sql`
    select id, name, email, email_verified, phone_number, phone_number_verified, role, banned, ban_reason, cod_blocked,
      cod_block_reason, is_test_user, locale, created_at
    from users where id = ${id} ${lock ? sql`for update` : sql``}`);
  const u = r.rows[0];
  if (!u) throw notFound("Customer");
  return u;
}

const isStaffOrSeller = (role: string) => rolesOf(role).some((r) => STAFF_OR_SELLER.has(r));
const isErased = (u: Pick<UserRow, "email">) => u.email.endsWith("@deleted.invalid");

/** An in-app notice plus an email (when the account has a real address). Email failures never fail the action. */
async function tellCustomer(db: Exec, userId: string, title: string, body: string, href = "/account") {
  await db.execute(sql`
    insert into notifications (user_id, channel, template_code, title, body, href, status)
    values (${userId}, 'inapp', 'account.privacy', ${title}, ${body}, ${href}, 'sent')`);
  const r = await db.execute<{ email: string }>(sql`select email from users where id = ${userId}`);
  const to = realEmail(r.rows[0]?.email);
  if (!to) return;
  try {
    await sendEmail(to, title, `${body}\n\n${env.WEB_URL}${href}`);
  } catch (e) {
    console.error("customer notice email failed", e instanceof Error ? e.message : e);
  }
}

// Customer detail ---------------------------------------------------------------------------------------------------

async function codLimit(db: Exec): Promise<number> {
  const r = await db.execute<{ v: number | null }>(sql`select (value->>'blockAfterRefusals')::int as v from settings where key = 'cod'`);
  return r.rows[0]?.v ?? DEFAULT_COD_SETTINGS.blockAfterRefusals;
}

async function customerDetail(db: Exec, id: string): Promise<AdminCustomerDetail> {
  const u = await loadUser(db, id);
  const [stats, addresses, orders, returns, refunds, codHistory, sessions, devices, tickets, requests, hist, limit] = await Promise.all([
    db.execute<{ orders: number; spent: string; cod_orders: number; refused: number; returns: number; refunds: string; open_tickets: number; last_order_at: Date | null }>(sql`
      select
        (select count(*)::int from orders o where o.user_id = ${id} and o.placed_at is not null) as orders,
        (select coalesce(sum(so.total_paise), 0) from seller_orders so join orders o on o.id = so.order_id where o.user_id = ${id} and ${COUNTS_AS_SALE}) as spent,
        (select count(*)::int from orders o where o.user_id = ${id} and o.payment_method = 'cod' and o.placed_at is not null) as cod_orders,
        (select count(*)::int from seller_orders so join orders o on o.id = so.order_id where o.user_id = ${id} and o.payment_method = 'cod' and so.status in ('rto_initiated','rto_delivered')) as refused,
        (select count(*)::int from returns r where r.user_id = ${id}) as returns,
        (select coalesce(sum(rf.amount_paise), 0) from refunds rf join seller_orders so on so.id = rf.seller_order_id join orders o on o.id = so.order_id where o.user_id = ${id} and rf.status in ('pending','processed')) as refunds,
        (select count(*)::int from support_tickets t where t.user_id = ${id} and t.status in ('open','acknowledged')) as open_tickets,
        (select max(o.placed_at) from orders o where o.user_id = ${id}) as last_order_at`),
    db.execute<{ id: string; label: string | null; name: string; phone: string | null; line1: string; locality: string; city: string; pincode: string; is_default: boolean }>(sql`
      select id, label, name, phone, line1, locality, city, pincode, is_default from addresses
      where user_id = ${id} and deleted_at is null order by is_default desc, created_at desc limit 20`),
    db.execute<{ id: string; order_no: string; placed_at: Date | null; payment_method: "online" | "cod"; payment_status: string; total_paise: string; shops: { name: string; status: string }[] }>(sql`
      select o.id, o.order_no, o.placed_at, o.payment_method, o.payment_status, o.total_paise,
        coalesce((select json_agg(json_build_object('name', st.name, 'status', so.status) order by so.sub_order_no)
          from seller_orders so join stores st on st.id = so.store_id where so.order_id = o.id), '[]') as shops
      from orders o where o.user_id = ${id} order by o.placed_at desc nulls last, o.created_at desc limit 50`),
    db.execute<{ id: string; order_id: string; sub_order_no: string; reason_code: string; status: string; created_at: Date }>(sql`
      select r.id, so.order_id, so.sub_order_no, r.reason_code, r.status, r.created_at from returns r
      join seller_orders so on so.id = r.seller_order_id where r.user_id = ${id} order by r.created_at desc limit 30`),
    db.execute<{ id: string; order_id: string; sub_order_no: string; amount_paise: string; status: string; reason: string; created_at: Date }>(sql`
      select rf.id, so.order_id, so.sub_order_no, rf.amount_paise, rf.status, rf.reason, rf.created_at from refunds rf
      join seller_orders so on so.id = rf.seller_order_id join orders o on o.id = so.order_id
      where o.user_id = ${id} order by rf.created_at desc limit 30`),
    db.execute<{ order_id: string; sub_order_no: string; store_name: string; total_paise: string; status: string; at: Date }>(sql`
      select so.order_id, so.sub_order_no, st.name as store_name, so.total_paise, so.status, so.updated_at as at
      from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id
      where o.user_id = ${id} and o.payment_method = 'cod' and so.status in ('rto_initiated','rto_delivered','delivery_failed')
      order by so.updated_at desc limit 30`),
    db.execute<{ id: string; user_agent: string | null; ip_address: string | null; created_at: Date; updated_at: Date; expires_at: Date }>(sql`
      select id, user_agent, ip_address, created_at, updated_at, expires_at from sessions
      where user_id = ${id} and expires_at > now() order by updated_at desc limit 30`),
    db.execute<{ id: string; platform: string; app: string; app_version: string | null; last_seen_at: Date | null }>(sql`
      select id, platform, app, app_version, last_seen_at from devices where user_id = ${id} order by last_seen_at desc nulls last limit 20`),
    db.execute<{ id: string; ticket_no: string; subject: string; kind: "help" | "grievance" | "dispute"; status: "open" | "acknowledged" | "resolved" | "closed"; created_at: Date }>(sql`
      select id, ticket_no, subject, kind, status, created_at from support_tickets where user_id = ${id} order by created_at desc limit 30`),
    db.execute<{ id: string; kind: string; status: string; due_at: Date; created_at: Date }>(sql`
      select id, kind, status, due_at, created_at from data_requests where user_id = ${id} order by created_at desc limit 20`),
    history(db, "customer", id),
    codLimit(db),
  ]);
  const s = stats.rows[0]!;
  return {
    id: u.id,
    name: u.name || "No name yet",
    phoneMasked: maskPhone(u.phone_number),
    phoneVerified: u.phone_number_verified,
    emailMasked: maskEmail(u.email),
    emailVerified: u.email_verified,
    roles: rolesOf(u.role),
    locale: u.locale,
    joinedAt: iso(u.created_at),
    banned: u.banned,
    banReason: u.ban_reason,
    codBlocked: u.cod_blocked,
    codBlockReason: u.cod_block_reason,
    codAutoBlocked: s.refused >= limit,
    isTestUser: u.is_test_user,
    erased: isErased(u),
    confirmWord: confirmWordFor(u.name),
    isStaffOrSeller: isStaffOrSeller(u.role),
    stats: {
      orders: s.orders,
      spentPaise: num(s.spent),
      codOrders: s.cod_orders,
      refusedCod: s.refused,
      returns: s.returns,
      refundsPaise: num(s.refunds),
      openTickets: s.open_tickets,
      lastOrderAt: isoOrNull(s.last_order_at),
    },
    addresses: addresses.rows.map((a) => ({
      id: a.id,
      label: a.label,
      name: a.name,
      area: [a.locality, a.city, a.pincode].filter(Boolean).join(", "),
      lineMasked: maskTail(a.line1),
      phoneMasked: maskPhone(a.phone),
      isDefault: a.is_default,
    })),
    orders: orders.rows.map((o) => ({
      id: o.id,
      orderNo: o.order_no,
      placedAt: isoOrNull(o.placed_at),
      paymentMethod: o.payment_method,
      paymentStatus: o.payment_status,
      totalPaise: num(o.total_paise),
      shops: o.shops as AdminCustomerDetail["orders"][number]["shops"],
    })),
    returns: returns.rows.map((r) => ({
      id: r.id,
      orderId: r.order_id,
      subOrderNo: r.sub_order_no,
      reason: r.reason_code.replaceAll("_", " "),
      status: r.status,
      createdAt: iso(r.created_at),
    })),
    refunds: refunds.rows.map((r) => ({
      id: r.id,
      orderId: r.order_id,
      subOrderNo: r.sub_order_no,
      amountPaise: num(r.amount_paise),
      status: r.status,
      reason: r.reason,
      createdAt: iso(r.created_at),
    })),
    codHistory: codHistory.rows.map((c) => ({
      orderId: c.order_id,
      subOrderNo: c.sub_order_no,
      storeName: c.store_name,
      totalPaise: num(c.total_paise),
      status: c.status as AdminCustomerDetail["codHistory"][number]["status"],
      at: iso(c.at),
    })),
    sessions: sessions.rows.map((x) => ({
      id: x.id,
      device: deviceLabel(x.user_agent).label,
      ipMasked: x.ip_address ? maskIp(x.ip_address) : null,
      createdAt: iso(x.created_at),
      lastActiveAt: iso(x.updated_at),
      expiresAt: iso(x.expires_at),
    })),
    devices: devices.rows.map((d) => ({
      id: d.id,
      platform: d.platform,
      app: d.app,
      appVersion: d.app_version,
      lastSeenAt: isoOrNull(d.last_seen_at),
    })),
    tickets: tickets.rows.map((t) => ({ id: t.id, ticketNo: t.ticket_no, subject: t.subject, kind: t.kind, status: t.status, createdAt: iso(t.created_at) })),
    dataRequests: requests.rows.map((d) => ({ id: d.id, kind: d.kind, status: d.status, dueAt: iso(d.due_at), createdAt: iso(d.created_at) })),
    history: hist,
  };
}

/** "103.21.4.77" → "103.21.•.•"; IPv6 keeps the first two groups. */
export function maskIp(ip: string): string {
  if (ip.includes(".")) {
    const p = ip.split(".");
    return p.length === 4 ? `${p[0]}.${p[1]}.•.•` : "•••";
  }
  const g = ip.split(":").filter(Boolean);
  return g.length >= 2 ? `${g[0]}:${g[1]}:…` : "•••";
}

const detail = os.admin.customer.detail
  .use(requireStaff("customers.view"))
  .handler(({ input, context }) => customerDetail(context.db, input.id));

const setCodBlock = os.admin.customer.setCodBlock.use(requireStaff("customers.manage")).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const u = await loadUser(tx, input.id, true);
    if (u.cod_blocked !== input.blocked) {
      await tx.execute(sql`
        update users set cod_blocked = ${input.blocked}, cod_block_reason = ${input.blocked ? input.reason : null}, updated_at = now()
        where id = ${input.id}`);
      await audit(tx, context, {
        action: input.blocked ? "customer.cod_block" : "customer.cod_unblock",
        entityType: "customer",
        entityId: input.id,
        before: { codBlocked: u.cod_blocked, reason: u.cod_block_reason },
        after: { codBlocked: input.blocked },
        reason: input.reason,
      });
    }
    return { codBlocked: input.blocked };
  });
});

const setBlock = os.admin.customer.setBlock.use(requireStaff("customers.manage")).handler(async ({ input, context }) => {
  if (input.id === context.user.id) throw badRequest("You can't block your own account.");
  return context.db.transaction(async (tx) => {
    const u = await loadUser(tx, input.id, true);
    // Both ways: unblocking here would bring back staff the owner deactivated, or a shop/rider blocked elsewhere.
    if (isStaffOrSeller(u.role))
      throw badRequest(
        input.blocked
          ? "This is a staff, shop or rider account. Change it from Staff or Sellers instead."
          : "This is a staff, shop or rider account. Reactivate it from Staff (staff) or Sellers (shop suspension) instead.",
      );
    if (input.blocked && !sameWord(input.confirm, confirmWordFor(u.name)))
      throw badRequest(`Type "${confirmWordFor(u.name)}" to confirm.`);
    let revoked = 0;
    if (u.banned !== input.blocked) {
      await tx.execute(sql`
        update users set banned = ${input.blocked}, ban_reason = ${input.blocked ? input.reason : null}, updated_at = now()
        where id = ${input.id}`);
      if (input.blocked) {
        const r = await tx.execute(sql`delete from sessions where user_id = ${input.id} returning id`);
        revoked = r.rows.length;
      }
      await audit(tx, context, {
        action: input.blocked ? "customer.block" : "customer.unblock",
        entityType: "customer",
        entityId: input.id,
        before: { banned: u.banned, reason: u.ban_reason },
        after: { banned: input.blocked, sessionsRevoked: revoked },
        reason: input.reason,
      });
    }
    return { banned: input.blocked, sessionsRevoked: revoked };
  });
});

const revokeSessions = os.admin.customer.revokeSessions.use(requireStaff("customers.manage")).handler(async ({ input, context }) => {
  if (input.id === context.user.id) throw badRequest("Use Sign out to end your own sessions.");
  return context.db.transaction(async (tx) => {
    const u = await loadUser(tx, input.id);
    if (isStaffOrSeller(u.role) && rolesOf(u.role).some((r) => r !== "seller" && r !== "rider" && r !== "customer"))
      throw badRequest("Staff sessions are managed from Staff and security.");
    const r = await tx.execute(sql`
      delete from sessions where user_id = ${input.id} ${input.sessionId ? sql`and id = ${input.sessionId}` : sql``} returning id`);
    if (input.sessionId && !r.rows.length) throw notFound("Session");
    await audit(tx, context, {
      action: "customer.revoke_sessions",
      entityType: "customer",
      entityId: input.id,
      after: { revoked: r.rows.length, sessionId: input.sessionId ?? "all" },
      reason: input.reason,
    });
    return { revoked: r.rows.length };
  });
});

const setTestUser = os.admin.customer.setTestUser.use(requireStaff("customers.manage")).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const u = await loadUser(tx, input.id, true);
    if (u.is_test_user !== input.isTest) {
      await tx.execute(sql`update users set is_test_user = ${input.isTest}, updated_at = now() where id = ${input.id}`);
      await audit(tx, context, {
        action: input.isTest ? "customer.mark_test" : "customer.unmark_test",
        entityType: "customer",
        entityId: input.id,
        before: { isTestUser: u.is_test_user },
        after: { isTestUser: input.isTest },
        reason: input.reason || null,
      });
    }
    return { isTestUser: input.isTest };
  });
});

// Data requests --------------------------------------------------------------------------------------------------

type DrRow = {
  id: string;
  kind: AdminDataRequestRow["kind"];
  status: DataRequestStatus;
  source: string;
  details: string | null;
  resolution: string | null;
  user_id: string | null;
  user_name: string | null;
  phone_number: string | null;
  email: string | null;
  due_at: Date;
  handler: string | null;
  export_id: string | null;
  export_status: string | null;
  completed_at: Date | null;
  created_at: Date;
};

const DR_SELECT = sql`
  select d.id, d.kind, d.status, d.source, d.details, d.resolution, d.user_id, u.name as user_name, u.phone_number, u.email,
    d.due_at, h.name as handler, d.export_id, e.status as export_status, d.completed_at, d.created_at
  from data_requests d left join users u on u.id = d.user_id left join users h on h.id = d.handled_by
  left join exports e on e.id = d.export_id`;

const OPEN_DR = (s: DataRequestStatus) => s === "open" || s === "in_progress";

const toDr = (d: DrRow): AdminDataRequestRow => ({
  id: d.id,
  kind: d.kind,
  status: d.status,
  source: d.source,
  details: d.details,
  resolution: d.resolution,
  customer: d.user_id
    ? {
        id: d.user_id,
        name: d.user_name || "No name yet",
        phoneMasked: maskPhone(d.phone_number),
        erased: !!d.email?.endsWith("@deleted.invalid"),
        confirmWord: confirmWordFor(d.user_name),
      }
    : null,
  dueAt: iso(d.due_at),
  overdue: OPEN_DR(d.status) && new Date(d.due_at).getTime() < Date.now(),
  handledBy: d.handler,
  exportId: d.export_id,
  exportStatus: d.export_status,
  completedAt: isoOrNull(d.completed_at),
  createdAt: iso(d.created_at),
});

async function loadDr(db: Exec, id: string, lock = false): Promise<AdminDataRequestRow> {
  if (lock) await db.execute(sql`select 1 from data_requests where id = ${id} for update`);
  const r = await db.execute<DrRow>(sql`${DR_SELECT} where d.id = ${id}`);
  if (!r.rows[0]) throw notFound("Data request");
  return toDr(r.rows[0]);
}

const KIND_WORD = { export: "a copy of your data", correction: "a correction to your data", deletion: "deleting your account" } as const;

const drList = os.admin.dataRequests.list.use(requireStaff("customers.manage")).handler(async ({ input, context }) => {
  const { db } = context;
  const like = input.q ? `%${input.q}%` : null;
  const digits = input.q?.replace(/\D/g, "") ?? "";
  const r = await db.execute<DrRow>(sql`${DR_SELECT}
    where (${input.status ?? null}::text is null or d.status = ${input.status ?? null})
      and (${input.kind ?? null}::text is null or d.kind = ${input.kind ?? null})
      and (${like}::text is null or u.name ilike ${like} or d.details ilike ${like}
        or (${digits.length >= 4} and u.phone_number like ${`%${digits}%`}))
    order by case when d.status in ('open','in_progress') then 0 else 1 end, d.due_at asc, d.created_at desc limit 300`);
  const c = await db.execute<{ status: DataRequestStatus; n: number; overdue: number }>(sql`
    select status, count(*)::int as n, count(*) filter (where status in ('open','in_progress') and due_at < now())::int as overdue
    from data_requests group by status`);
  return {
    items: r.rows.map(toDr),
    counts: Object.fromEntries(DATA_REQUEST_STATUSES.map((s) => [s, c.rows.find((x) => x.status === s)?.n ?? 0])) as Record<DataRequestStatus, number>,
    overdue: c.rows.reduce((a, x) => a + x.overdue, 0),
  };
});

const drGet = os.admin.dataRequests.get
  .use(requireStaff("customers.manage"))
  .handler(async ({ input, context }) => ({ ...(await loadDr(context.db, input.id)), history: await history(context.db, "data_request", input.id) }));

const drCreate = os.admin.dataRequests.create.use(requireStaff("customers.manage")).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    await loadUser(tx, input.userId);
    const open = await tx.execute(sql`
      select 1 from data_requests where user_id = ${input.userId} and kind = ${input.kind} and status in ('open','in_progress')`);
    if (open.rows.length) throw conflict("This customer already has an open request of this kind.");
    const id = await openDataRequest(tx, { userId: input.userId, kind: input.kind, source: input.source, details: input.details });
    await audit(tx, context, {
      action: "data_request.create",
      entityType: "data_request",
      entityId: id,
      after: { kind: input.kind, source: input.source, userId: input.userId },
    });
    return loadDr(tx, id);
  });
});

async function setDrStatus(tx: Tx, actor: AdminActor, d: AdminDataRequestRow, status: DataRequestStatus, note: string | null, action: string) {
  await tx.execute(sql`
    update data_requests set status = ${status}, handled_by = ${actor.user.id}, updated_at = now(),
      resolution = coalesce(${note}, resolution),
      completed_at = ${status === "completed" || status === "rejected" ? sql`now()` : sql`null`}
    where id = ${d.id}`);
  await audit(tx, actor, {
    action,
    entityType: "data_request",
    entityId: d.id,
    before: { status: d.status },
    after: { status },
    reason: note,
  });
  if (d.customer) await audit(tx, actor, { action, entityType: "customer", entityId: d.customer.id, after: { dataRequest: d.id, kind: d.kind, status }, reason: note });
}

const drUpdate = os.admin.dataRequests.update.use(requireStaff("customers.manage")).handler(async ({ input, context }) => {
  const out = await context.db.transaction(async (tx) => {
    const d = await loadDr(tx, input.id, true);
    if (input.action === "start") {
      if (d.status !== "open") throw badRequest("Only a new request can be started.");
      await setDrStatus(tx, context, d, "in_progress", input.note ?? null, "data_request.start");
    } else if (input.action === "reject") {
      if (!OPEN_DR(d.status)) throw badRequest("This request is already finished.");
      if (!input.note) throw badRequest("Say why, in words the customer will understand.");
      await setDrStatus(tx, context, d, "rejected", input.note, "data_request.reject");
    } else {
      if (OPEN_DR(d.status)) throw badRequest("This request is still open.");
      await tx.execute(sql`update data_requests set completed_at = null where id = ${d.id}`);
      await setDrStatus(tx, context, d, "in_progress", input.note ?? null, "data_request.reopen");
    }
    return loadDr(tx, input.id);
  });
  if (input.action === "reject" && out.customer)
    await tellCustomer(
      context.db,
      out.customer.id,
      "About your privacy request",
      `We couldn't complete your request for ${KIND_WORD[out.kind]}: ${input.note}. Reply to this email or report a problem if you disagree.`,
    );
  return out;
});

const drMakeExport = os.admin.dataRequests.makeExport.use(requireStaff("customers.manage")).handler(async ({ input, context }) => {
  const d = await loadDr(context.db, input.id);
  if (d.kind !== "export") throw badRequest("Only an export request makes a data file.");
  if (!OPEN_DR(d.status)) throw badRequest("This request is already finished.");
  if (!d.customer) throw badRequest("This account no longer exists.");
  const job = await createExport(context.db, context, {
    kind: "customer_personal_data",
    format: input.format,
    params: { userId: d.customer.id, requestId: d.id },
  });
  await context.db.transaction(async (tx) => {
    await tx.execute(sql`
      update data_requests set export_id = ${job.id}, status = 'in_progress', handled_by = ${context.user.id}, updated_at = now()
      where id = ${d.id}`);
    await audit(tx, context, { action: "data_request.export", entityType: "data_request", entityId: d.id, after: { exportId: job.id, format: input.format } });
  });
  return loadDr(context.db, d.id);
});

const drComplete = os.admin.dataRequests.complete.use(requireStaff("customers.manage")).handler(async ({ input, context }) => {
  const out = await context.db.transaction(async (tx) => {
    const d = await loadDr(tx, input.id, true);
    if (!OPEN_DR(d.status)) throw badRequest("This request is already finished.");
    if (d.kind === "deletion") throw badRequest("Use “Erase personal data” to finish a deletion request.");
    if (d.kind === "export" && d.exportStatus !== "ready") throw badRequest("Make the data file first, then send it and mark the request done.");
    await setDrStatus(tx, context, d, "completed", input.note, "data_request.complete");
    return loadDr(tx, input.id);
  });
  if (out.customer)
    await tellCustomer(context.db, out.customer.id, "Your privacy request is done", `We've completed your request for ${KIND_WORD[out.kind]}. ${input.note}`);
  return out;
});

const drCorrect = os.admin.dataRequests.correct.use(requireStaff("customers.manage")).handler(async ({ input, context }) => {
  if (!input.name && !input.email) throw badRequest("Enter the corrected name or email.");
  const out = await context.db.transaction(async (tx) => {
    const d = await loadDr(tx, input.id, true);
    if (d.kind !== "correction") throw badRequest("This isn't a correction request.");
    if (!OPEN_DR(d.status)) throw badRequest("This request is already finished.");
    if (!d.customer) throw badRequest("This account no longer exists.");
    const u = await loadUser(tx, d.customer.id, true);
    // Like erase: a new email on a staff, shop or rider account would let a password reset sent there take it over.
    const member = await tx.execute(sql`select 1 from seller_members where user_id = ${u.id} limit 1`);
    if (isStaffOrSeller(u.role) || member.rows.length)
      throw badRequest("This account runs a shop, delivers or is staff. Change its details from Sellers or Staff instead.");
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    if (input.name && input.name !== u.name) {
      before.name = u.name;
      after.name = input.name;
      await tx.execute(sql`update users set name = ${input.name}, updated_at = now() where id = ${u.id}`);
    }
    if (input.email) {
      const email = input.email.toLowerCase();
      if (email !== u.email.toLowerCase()) {
        const taken = await tx.execute(sql`select 1 from users where lower(email) = ${email} and id <> ${u.id}`);
        if (taken.rows.length) throw conflict("That email is already used by another NEIKart account.");
        before.email = realEmail(u.email);
        after.email = email;
        // A changed address must be verified again before it is used to sign in.
        await tx.execute(sql`update users set email = ${email}, email_verified = false, updated_at = now() where id = ${u.id}`);
      }
    }
    await audit(tx, context, { action: "customer.correct", entityType: "customer", entityId: u.id, before, after, reason: input.note });
    await setDrStatus(tx, context, d, "completed", input.note, "data_request.complete");
    return loadDr(tx, input.id);
  });
  if (out.customer)
    await tellCustomer(context.db, out.customer.id, "Your details were corrected", `We've updated your account as you asked. ${input.note}`);
  return out;
});

/**
 * Anonymises a customer: personal details and everything kept only for convenience go; orders, invoices, payments,
 * refunds, the ledger, grievance records and the audit log stay (law: 8 years), now pointing at "Deleted customer".
 */
export async function anonymiseCustomer(tx: Tx, userId: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  const run = async (key: string, q: ReturnType<typeof sql>) => {
    const r = await tx.execute(q);
    counts[key] = r.rowCount ?? r.rows.length;
  };
  await tx.execute(sql`
    update users set name = ${ERASED_NAME}, email = ${`${userId}@deleted.invalid`}, email_verified = false,
      phone_number = null, phone_number_verified = false, image = null, banned = true,
      ban_reason = 'Account deleted at the customer''s request', cod_blocked = false, cod_block_reason = null,
      updated_at = now()
    where id = ${userId}`);
  await run("sessions", sql`delete from sessions where user_id = ${userId}`);
  await run("signInMethods", sql`delete from auth_accounts where user_id = ${userId}`);
  await run("passkeys", sql`delete from passkeys where user_id = ${userId}`);
  await run("twoFactors", sql`delete from two_factors where user_id = ${userId}`);
  await run("devices", sql`delete from devices where user_id = ${userId}`);
  await run("carts", sql`delete from carts where user_id = ${userId}`);
  await run("wishlist", sql`delete from wishlists where user_id = ${userId}`);
  await run("recentlyViewed", sql`delete from recently_viewed where user_id = ${userId}`);
  await run("searches", sql`delete from search_history where user_id = ${userId}`);
  await run("stockAlerts", sql`delete from stock_alerts where user_id = ${userId}`);
  await run("notificationPreferences", sql`delete from notification_preferences where user_id = ${userId}`);
  await run("notifications", sql`delete from notifications where user_id = ${userId}`);
  await run("consents", sql`delete from consents where user_id = ${userId}`);
  await run("savedViews", sql`delete from saved_views where user_id = ${userId}`);
  await run("addresses", sql`
    update addresses set label = 'Removed', name = ${ERASED_NAME}, phone = '0000000000', line1 = 'Removed', line2 = null,
      landmark = null, deleted_at = coalesce(deleted_at, now()), is_default = false, updated_at = now()
    where user_id = ${userId}`);
  await run("reviews", sql`update reviews set author_name = 'Former customer' where user_id = ${userId}`);
  await run("couponUses", sql`update coupon_redemptions set phone = null, device_id = null where user_id = ${userId}`);
  await run("returns", sql`update returns set refund_upi = null where user_id = ${userId} and refund_upi is not null`);
  return counts;
}

const drErase = os.admin.dataRequests.erase.use(requireStaff("customers.manage")).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const d = await loadDr(tx, input.id, true);
    if (d.kind !== "deletion") throw badRequest("This isn't a deletion request.");
    if (!OPEN_DR(d.status)) throw badRequest("This request is already finished.");
    if (!d.customer) throw badRequest("This account no longer exists.");
    const u = await loadUser(tx, d.customer.id, true);
    if (isErased(u)) throw badRequest("This account is already erased.");
    if (isStaffOrSeller(u.role))
      throw badRequest("This account runs a shop, delivers or is staff. Close that first (Sellers or Staff), then erase.");
    if (!sameWord(input.confirm, confirmWordFor(u.name))) throw badRequest(`Type "${confirmWordFor(u.name)}" to confirm.`);
    const active = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from seller_orders so join orders o on o.id = so.order_id where o.user_id = ${u.id} and so.status in ${ACTIVE_ORDER}`);
    if ((active.rows[0]?.n ?? 0) > 0)
      throw conflict("This customer has orders on the way. Wait until they are delivered or cancelled.");
    const to = realEmail(u.email);
    const counts = await anonymiseCustomer(tx, u.id);
    await tx.execute(sql`
      update support_tickets set status = 'resolved', resolved_at = now(), updated_at = now()
      where user_id = ${u.id} and subject = ${DELETION_SUBJECT} and status in ('open','acknowledged')`);
    await audit(tx, context, {
      action: "customer.erase",
      entityType: "customer",
      entityId: u.id,
      before: { name: u.name, phone: u.phone_number, email: realEmail(u.email) },
      after: { erased: true, removed: counts, kept: ["orders", "invoices", "payments", "refunds", "ledger", "grievance records", "audit log"] },
      reason: input.note,
    });
    await setDrStatus(tx, context, d, "completed", input.note, "data_request.complete");
    // The confirmation goes to the address they had, before it was removed (nothing else is sent afterwards).
    if (to) {
      try {
        await sendEmail(
          to,
          "Your NEIKart account has been deleted",
          "As you asked, we've deleted your NEIKart account and your personal details. We keep order and tax records for 8 years because the law requires it; they no longer show your name or contact details.",
        );
      } catch (e) {
        console.error("erase email failed", e instanceof Error ? e.message : e);
      }
    }
    return loadDr(tx, input.id);
  });
});

// The personal-data file (exports registry: private storage, 15-minute links, audited) ----------------------------

type PdRow = { section: string; record: string; field: string; value: string };

function flatten(section: string, record: string, value: unknown, out: PdRow[], prefix = "") {
  if (value === null || value === undefined) return;
  if (typeof value === "object" && !Array.isArray(value) && !(value instanceof Date)) {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) flatten(section, record, v, out, prefix ? `${prefix}.${k}` : k);
    return;
  }
  if (Array.isArray(value)) {
    if (value.every((v) => v === null || typeof v !== "object")) {
      out.push({ section, record, field: prefix || "value", value: value.join(", ") });
      return;
    }
    value.forEach((v, i) => flatten(section, record, v, out, `${prefix}[${i + 1}]`));
    return;
  }
  out.push({ section, record, field: prefix || "value", value: value instanceof Date ? value.toISOString() : String(value) });
}

export async function personalDataRows(db: Db, userId: string): Promise<PdRow[]> {
  const out: PdRow[] = [];
  const p = await db.execute<Record<string, unknown>>(sql`
    select name, email, email_verified, phone_number, locale, created_at from users where id = ${userId}`);
  const profile = p.rows[0];
  if (!profile) return out;
  if (typeof profile.email === "string" && !realEmail(profile.email)) profile.email = null;
  flatten("Profile", "Account", profile, out);
  const orders = await db.execute<Record<string, unknown>>(sql`
    select o.order_no, o.placed_at, o.payment_method, o.payment_status, o.total_paise, o.address,
      (select jsonb_agg(jsonb_build_object('item', oi.title_snapshot, 'qty', oi.qty, 'linePaise', oi.line_total_paise))
        from seller_orders so join order_items oi on oi.seller_order_id = so.id where so.order_id = o.id) as items
    from orders o where o.user_id = ${userId} order by o.placed_at desc nulls last limit 2000`);
  for (const o of orders.rows) flatten("Orders", String(o.order_no), o, out);
  for (const [key, table, drop] of EXPORT_TABLES) {
    const rows = await db
      .execute<{ row: Record<string, unknown> }>(
        sql`select to_jsonb(t) - ${`{${[...drop, "id"].join(",")}}`}::text[] as row from ${sql.identifier(table)} t where t.user_id = ${userId} limit 2000`,
      )
      .catch(() => ({ rows: [] as { row: Record<string, unknown> }[] }));
    rows.rows.forEach((r, i) => flatten(key, `${i + 1}`, r.row, out));
  }
  return out;
}

registerExport<{ userId: string; requestId?: string }, PdRow>("customer_personal_data", {
  permission: "customers.manage",
  title: "Personal data",
  description: "Everything NEIKart holds about one customer, for a data request under the DPDP Act. Amounts are in paise.",
  params: z.object({ userId: z.uuid(), requestId: z.uuid().optional() }),
  columns: [
    { header: "Section", type: "text", value: (r) => r.section, width: 18 },
    { header: "Record", type: "text", value: (r) => r.record, width: 16 },
    { header: "Field", type: "text", value: (r) => r.field, width: 28 },
    { header: "Value", type: "text", value: (r) => r.value, width: 60 },
  ],
  rows: (db, p) => personalDataRows(db, p.userId),
});

export const customersAdminRouter = {
  customer: { detail, setCodBlock, setBlock, revokeSessions, setTestUser },
  dataRequests: {
    list: drList,
    get: drGet,
    create: drCreate,
    update: drUpdate,
    makeExport: drMakeExport,
    complete: drComplete,
    correct: drCorrect,
    erase: drErase,
  },
};

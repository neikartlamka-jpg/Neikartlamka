/**
 * Customer care (phase2plan.md 4.5): grievances (legal: acknowledge within 48 hours, resolve within one month,
 * copy to the complainant, escalation to the grievance officer, report export) and disputes (customer vs shop,
 * one thread with evidence photos, SLA clock, outcome). Plus review moderation extras (4.12): keyword flags and
 * hiding any review with a reason.
 *
 * Money stays with the orders/refunds flow: a dispute's refund outcome links to the order page, where the refund
 * is made (with its own approval rules). Nothing here moves money.
 */
import { sql } from "drizzle-orm";
import { z } from "zod";
import {
  DISPUTE_OUTCOMES,
  TICKET_STATUSES,
  type AdminCareRow,
  type AdminDisputeDetail,
  type CareAction,
  type DisputeOutcome,
  type TicketStatus,
} from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { adminLink, env } from "../../env";
import { registerExport } from "../../lib/exports";
import { sendEmail } from "../../lib/notify";
import { isPlaceholderEmail, maskPhone } from "../../lib/pii";
import { badRequest, notFound, os, requireStaff } from "../../orpc";
import { refreshRatings } from "../account/extras";
import { ticketNumber } from "../account/support-desk";
import { audit, history, iso, isoOrNull, num, tellSeller } from "./audit";

type Exec = Db | Tx;

/** Disputes: the shop answers within a day, support decides within three (phase2plan.md 4.5 "SLA countdown"). */
export const DISPUTE_SLA = { ackHours: 24, resolveHours: 72 } as const;
/** "Near the deadline" for the dashboard: a grievance with under 12 hours left to acknowledge. */
export const NEAR_ACK_HOURS = 12;

export const OUTCOME_LABEL: Record<DisputeOutcome, string> = {
  refund_full: "Full refund to the customer",
  refund_partial: "Part refund to the customer",
  replacement: "Replacement sent",
  seller_wins: "Decided for the shop",
  withdrawn: "Withdrawn by the customer",
  other: "Other",
};

type CareDb = {
  id: string;
  ticket_no: string;
  kind: AdminCareRow["kind"];
  subject: string;
  status: TicketStatus;
  source: string;
  user_id: string | null;
  user_name: string | null;
  phone_number: string | null;
  order_id: string | null;
  order_no: string | null;
  sub_order_no: string | null;
  store_name: string | null;
  assignee: string | null;
  acknowledge_by: Date | null;
  resolve_by: Date | null;
  acknowledged_at: Date | null;
  escalated_at: Date | null;
  resolved_at: Date | null;
  outcome: string | null;
  message_count: number;
  last_message_at: Date | null;
  created_at: Date;
};

const SELECT = sql`
  select t.id, t.ticket_no, t.kind, t.subject, t.status, t.source, t.user_id, u.name as user_name, u.phone_number,
    o.id as order_id, o.order_no, so.sub_order_no, st.name as store_name, a.name as assignee,
    t.acknowledge_by, t.resolve_by, t.acknowledged_at, t.escalated_at, t.resolved_at, t.outcome, t.created_at,
    (select count(*)::int from ticket_messages m where m.ticket_id = t.id) as message_count,
    (select max(m.created_at) from ticket_messages m where m.ticket_id = t.id) as last_message_at
  from support_tickets t left join users u on u.id = t.user_id left join users a on a.id = t.assigned_to
  left join seller_orders so on so.id = t.seller_order_id left join orders o on o.id = so.order_id
  left join stores st on st.id = so.store_id`;

/** Which deadline is running: acknowledgement until it is acknowledged, then resolution until resolved/closed. */
export function careClock(t: { status: TicketStatus; acknowledged_at: Date | null; acknowledge_by: Date | null; resolve_by: Date | null }, now = Date.now()) {
  if (t.status === "resolved" || t.status === "closed") return { clock: null, minutesLeft: null };
  const acked = t.status === "acknowledged" || !!t.acknowledged_at;
  const due = acked ? t.resolve_by : t.acknowledge_by;
  return {
    clock: (acked ? "resolve" : "ack") as "ack" | "resolve",
    minutesLeft: due ? Math.floor((new Date(due).getTime() - now) / 60_000) : null,
  };
}

const toRow = (t: CareDb): AdminCareRow => ({
  id: t.id,
  ticketNo: t.ticket_no,
  kind: t.kind,
  subject: t.subject,
  status: t.status,
  source: t.source,
  customer: t.user_id ? { id: t.user_id, name: t.user_name || "No name yet", phoneMasked: maskPhone(t.phone_number) } : null,
  order:
    t.order_id && t.order_no && t.sub_order_no
      ? { id: t.order_id, orderNo: t.order_no, subOrderNo: t.sub_order_no, storeName: t.store_name ?? "" }
      : null,
  assignee: t.assignee,
  acknowledgeBy: isoOrNull(t.acknowledge_by),
  resolveBy: isoOrNull(t.resolve_by),
  acknowledgedAt: isoOrNull(t.acknowledged_at),
  escalatedAt: isoOrNull(t.escalated_at),
  resolvedAt: isoOrNull(t.resolved_at),
  outcome: t.outcome,
  ...careClock(t),
  messageCount: t.message_count,
  lastMessageAt: isoOrNull(t.last_message_at),
  createdAt: iso(t.created_at),
});

/** SQL for "the running clock's deadline" (null when finished). */
const DUE = sql`(case when t.status in ('resolved','closed') then null when t.status = 'acknowledged' or t.acknowledged_at is not null then t.resolve_by else t.acknowledge_by end)`;

const slaWhere = (sla: "all" | "due_soon" | "overdue" | "escalated") =>
  sla === "overdue"
    ? sql`and ${DUE} < now()`
    : sla === "due_soon"
      ? sql`and ${DUE} >= now() and ${DUE} < now() + make_interval(hours => ${NEAR_ACK_HOURS})`
      : sla === "escalated"
        ? sql`and t.escalated_at is not null and t.status in ('open','acknowledged')`
        : sql``;

async function careRows(db: Exec, f: { kind: "grievance" | "dispute"; status?: TicketStatus; sla: "all" | "due_soon" | "overdue" | "escalated"; q?: string; limit?: number }) {
  const like = f.q ? `%${f.q}%` : null;
  const digits = f.q?.replace(/\D/g, "") ?? "";
  const r = await db.execute<CareDb>(sql`${SELECT}
    where t.kind = ${f.kind}
      and (${f.status ?? null}::text is null or t.status = ${f.status ?? null})
      ${slaWhere(f.sla)}
      and (${like}::text is null or t.ticket_no ilike ${like} or t.subject ilike ${like} or u.name ilike ${like}
        or o.order_no ilike ${like} or so.sub_order_no ilike ${like} or st.name ilike ${like}
        or (${digits.length >= 4} and u.phone_number like ${`%${digits}%`}))
    order by case when t.status in ('open','acknowledged') then 0 else 1 end, ${DUE} asc nulls last, t.created_at desc
    limit ${f.limit ?? 300}`);
  return r.rows.map(toRow);
}

async function evidence(db: Exec, sellerOrderId: string | null, mediaIds: string[]) {
  // The order's return photos, plus photos sent with a message. A shop's dispute photo (seller/dispute-photos.ts)
  // shows once the reply carrying it is sent, not while it is only uploaded.
  const r = await db.execute<{ id: string }>(sql`
    select md.id from media md where md.owner_type = 'return' and md.status <> 'hidden'
      and ((${sellerOrderId}::uuid is not null and md.owner_id = ${sellerOrderId}::uuid and not exists (
          select 1 from seller_orders eso join stores est on est.id = eso.store_id join seller_members esm on esm.seller_id = est.seller_id
          where eso.id = md.owner_id and esm.user_id = md.uploaded_by))
        or md.id = any(${`{${mediaIds.join(",")}}`}::uuid[]))
    order by md.created_at limit 24`);
  return r.rows.map((m) => ({ id: m.id, url: `/return-photo/${m.id}` }));
}

async function careDetail(db: Exec, id: string): Promise<AdminDisputeDetail> {
  const r = await db.execute<CareDb & { seller_order_id: string | null; seller_id: string | null; so_total: string | null; so_status: string | null }>(sql`
    select x.*, t2.seller_order_id, so2.store_id, st2.seller_id, so2.total_paise as so_total, so2.status as so_status
    from (${SELECT} where t.id = ${id}) x
    join support_tickets t2 on t2.id = x.id
    left join seller_orders so2 on so2.id = t2.seller_order_id left join stores st2 on st2.id = so2.store_id`);
  const t = r.rows[0];
  if (!t) throw notFound("Ticket");
  const [m, refunds] = await Promise.all([
    db.execute<{ id: string; body: string; author_role: string | null; author_id: string | null; author: string | null; is_internal: boolean; media_ids: string[]; created_at: Date }>(sql`
      select m.id, m.body, m.author_role, m.author_id, u.name as author, m.is_internal, m.media_ids, m.created_at
      from ticket_messages m left join users u on u.id = m.author_id where m.ticket_id = ${id} order by m.created_at`),
    t.seller_order_id
      ? db.execute<{ id: string; amount_paise: string; status: string; created_at: Date }>(sql`
          select id, amount_paise, status, created_at from refunds where seller_order_id = ${t.seller_order_id} order by created_at`)
      : Promise.resolve({ rows: [] as { id: string; amount_paise: string; status: string; created_at: Date }[] }),
  ]);
  const photos = await evidence(db, t.seller_order_id, m.rows.flatMap((x) => x.media_ids ?? []));
  const sellerName = t.store_name;
  return {
    ...toRow(t),
    seller: t.seller_id && sellerName ? { id: t.seller_id, name: sellerName } : null,
    orderTotalPaise: t.so_total === null ? null : num(t.so_total),
    orderStatus: (t.so_status as AdminDisputeDetail["orderStatus"]) ?? null,
    messages: m.rows.map((x, i) => {
      const role = (x.author_role ?? (x.author_id && x.author_id === t.user_id ? "customer" : x.author_id ? "staff" : "system")) as AdminDisputeDetail["messages"][number]["authorRole"];
      const own = new Set(x.media_ids ?? []);
      return {
        id: x.id,
        body: x.body,
        authorRole: role,
        author: role === "staff" ? (x.author ?? "NEIKart support") : role === "seller" ? (sellerName ?? "Shop") : role === "system" ? "NEIKart" : (x.author || "Customer"),
        isInternal: x.is_internal,
        // Order evidence shows on the first message; photos attached to a message show on it.
        photos: photos.filter((p) => own.has(p.id) || (i === 0 && !m.rows.some((y) => (y.media_ids ?? []).includes(p.id)))),
        createdAt: iso(x.created_at),
      };
    }),
    refunds: refunds.rows.map((x) => ({ id: x.id, amountPaise: num(x.amount_paise), status: x.status, createdAt: iso(x.created_at) })),
    history: await history(db, "support_ticket", id),
  };
}

// Queue for the dashboard -------------------------------------------------------------------------------------------

/** The numbers the dashboard shows (and the most urgent few). Read-only; also exported for the dashboard module. */
export async function careQueue(db: Exec) {
  const c = await db.execute<Record<string, number>>(sql`
    select
      count(*) filter (where t.kind = 'grievance' and t.status = 'open' and t.acknowledged_at is null and t.acknowledge_by >= now()
        and t.acknowledge_by < now() + make_interval(hours => ${NEAR_ACK_HOURS}))::int as near_ack,
      count(*) filter (where t.kind = 'grievance' and t.status = 'open' and t.acknowledged_at is null and t.acknowledge_by < now())::int as ack_missed,
      count(*) filter (where t.kind = 'grievance' and t.status in ('open','acknowledged'))::int as grievances_open,
      count(*) filter (where t.kind = 'dispute' and t.status in ('open','acknowledged'))::int as disputes_open,
      count(*) filter (where t.kind = 'dispute' and ${DUE} < now())::int as disputes_late,
      count(*) filter (where t.kind = 'help' and t.status = 'open')::int as waiting,
      (select count(*)::int from data_requests where status in ('open','in_progress')) as dr_open,
      (select count(*)::int from data_requests where status in ('open','in_progress') and due_at < now()) as dr_late,
      (select count(distinct review_id)::int from review_reports where status = 'open') as reviews
    from support_tickets t`);
  const x = c.rows[0]!;
  const urgent = await db.execute<CareDb>(sql`${SELECT}
    where t.kind in ('grievance','dispute') and t.status in ('open','acknowledged') and ${DUE} < now() + make_interval(hours => ${NEAR_ACK_HOURS})
    order by ${DUE} asc limit 6`);
  return {
    grievancesNearAck: x.near_ack ?? 0,
    grievancesAckMissed: x.ack_missed ?? 0,
    grievancesOpen: x.grievances_open ?? 0,
    disputesOpen: x.disputes_open ?? 0,
    disputesPastSla: x.disputes_late ?? 0,
    ticketsWaiting: x.waiting ?? 0,
    dataRequestsOpen: x.dr_open ?? 0,
    dataRequestsOverdue: x.dr_late ?? 0,
    reviewsReported: x.reviews ?? 0,
    urgent: urgent.rows.map(toRow),
  };
}

const queue = os.admin.care.queue.use(requireStaff(["care.manage", "customers.manage"])).handler(({ context }) => careQueue(context.db));

const list = os.admin.care.list.use(requireStaff("care.manage")).handler(async ({ input, context }) => {
  const { db } = context;
  const items = await careRows(db, input);
  const c = await db.execute<{ status: TicketStatus; n: number; soon: number; late: number }>(sql`
    select t.status, count(*)::int as n,
      count(*) filter (where ${DUE} >= now() and ${DUE} < now() + make_interval(hours => ${NEAR_ACK_HOURS}))::int as soon,
      count(*) filter (where ${DUE} < now())::int as late
    from support_tickets t where t.kind = ${input.kind} group by t.status`);
  return {
    items,
    counts: Object.fromEntries(TICKET_STATUSES.map((s) => [s, c.rows.find((x) => x.status === s)?.n ?? 0])) as Record<TicketStatus, number>,
    dueSoon: c.rows.reduce((a, x) => a + x.soon, 0),
    overdue: c.rows.reduce((a, x) => a + x.late, 0),
  };
});

const detail = os.admin.care.detail.use(requireStaff("care.manage")).handler(({ input, context }) => careDetail(context.db, input.id));

// Actions -----------------------------------------------------------------------------------------------------------

const realEmail = (e: string | null | undefined) => (e && !isPlaceholderEmail(e) ? e : null);

async function tellComplainant(db: Exec, ticketId: string, title: string, body: string) {
  const r = await db.execute<{ user_id: string | null; email: string | null }>(sql`
    select t.user_id, u.email from support_tickets t left join users u on u.id = t.user_id where t.id = ${ticketId}`);
  const t = r.rows[0];
  if (!t?.user_id) return;
  await db.execute(sql`
    insert into notifications (user_id, channel, template_code, title, body, href, status)
    values (${t.user_id}, 'inapp', 'support.update', ${title}, ${body}, '/account/support', 'sent')`);
  const to = realEmail(t.email);
  if (!to) return;
  try {
    await sendEmail(to, title, `${body}\n\nSee your ticket: ${env.WEB_URL}/account/support`);
  } catch (e) {
    console.error("care email failed", e instanceof Error ? e.message : e);
  }
}

async function tellShop(db: Exec, ticketId: string, title: string, body: string) {
  const r = await db.execute<{ seller_id: string | null }>(sql`
    select st.seller_id from support_tickets t join seller_orders so on so.id = t.seller_order_id join stores st on st.id = so.store_id
    where t.id = ${ticketId} and t.kind = 'dispute'`);
  const sellerId = r.rows[0]?.seller_id;
  if (sellerId) await tellSeller(db, sellerId, title, body, `/disputes/${ticketId}`);
}

const ALLOWED: Record<CareAction, TicketStatus[]> = {
  acknowledge: ["open"],
  escalate: ["open", "acknowledged"],
  resolve: ["open", "acknowledged"],
  close: ["open", "acknowledged", "resolved"],
  reopen: ["resolved", "closed"],
  assign_me: ["open", "acknowledged"],
};

const action = os.admin.care.action.use(requireStaff("care.manage")).handler(async ({ input, context }) => {
  const { db, user } = context;
  const before = await careDetail(db, input.id);
  if (!ALLOWED[input.action].includes(before.status))
    throw badRequest(`A ${before.status} ticket can't be ${input.action === "assign_me" ? "assigned" : `${input.action}d`}.`);
  if (input.action === "resolve" && before.kind === "dispute" && !input.outcome)
    throw badRequest("Choose the outcome of the dispute.");
  if ((input.action === "escalate" || input.action === "resolve") && !input.note && before.kind !== "help")
    throw badRequest(input.action === "escalate" ? "Say why it needs the grievance officer." : "Write what was decided; the customer gets this.");
  const outcome = input.outcome ? `${OUTCOME_LABEL[input.outcome]}${input.note ? `: ${input.note}` : ""}` : (input.note ?? null);

  await db.transaction(async (tx) => {
    await tx.execute(sql`select 1 from support_tickets where id = ${input.id} for update`);
    const set =
      input.action === "acknowledge"
        ? sql`status = 'acknowledged', acknowledged_at = coalesce(acknowledged_at, now())`
        : input.action === "escalate"
          ? sql`escalated_at = now(), assigned_to = null`
          : input.action === "resolve"
            ? sql`status = 'resolved', resolved_at = now(), acknowledged_at = coalesce(acknowledged_at, now()), outcome = ${outcome}`
            : input.action === "close"
              ? sql`status = 'closed', resolved_at = coalesce(resolved_at, now())`
              : input.action === "reopen"
                ? sql`status = case when acknowledged_at is null then 'open' else 'acknowledged' end, resolved_at = null`
                : sql`assigned_to = ${user.id}`;
    await tx.execute(sql`update support_tickets set ${set}, updated_at = now() where id = ${input.id}`);
    if (input.note && input.action !== "resolve")
      await tx.execute(sql`
        insert into ticket_messages (ticket_id, author_id, author_role, body, is_internal)
        values (${input.id}, ${user.id}, 'staff', ${`${input.action === "escalate" ? "Escalated to the grievance officer" : input.action[0]!.toUpperCase() + input.action.slice(1).replace("_", " ")}: ${input.note}`}, true)`);
    if (input.action === "resolve" && outcome)
      await tx.execute(sql`
        insert into ticket_messages (ticket_id, author_id, author_role, body, is_internal)
        values (${input.id}, ${user.id}, 'staff', ${`Decision: ${outcome}`}, false)`);
    await audit(tx, context, {
      action: `${before.kind === "help" ? "support" : before.kind}.${input.action}`,
      entityType: "support_ticket",
      entityId: input.id,
      before: { status: before.status, escalated: !!before.escalatedAt },
      after: { action: input.action, outcome: input.outcome ?? null },
      reason: input.note ?? null,
    });
  });

  // Who hears about it (never fails the action).
  const no = before.ticketNo;
  if (input.action === "acknowledge")
    await tellComplainant(db, input.id, `We've received your ${before.kind === "grievance" ? "complaint" : "case"} ${no}`, `Your ${before.kind === "grievance" ? "complaint" : "case"} "${before.subject}" is being looked at. We'll resolve it by ${fmt(before.resolveBy)}.`);
  if (input.action === "resolve") {
    await tellComplainant(db, input.id, `Ticket ${no} resolved`, `Our decision on "${before.subject}": ${outcome ?? "resolved"}. If you're not satisfied, reply to the ticket.`);
    await tellShop(db, input.id, `Dispute ${no} decided`, `Decision: ${outcome ?? "resolved"}.`);
  }
  if (input.action === "escalate") {
    const to = env.GRIEVANCE_OFFICER_EMAIL || env.SUPPORT_EMAIL;
    if (to) {
      try {
        await sendEmail(
          to,
          `[${no}] Escalated: ${before.subject}`,
          [`${before.kind === "grievance" ? "Grievance" : "Dispute"} ${no} was escalated to the grievance officer.`, "", `Why: ${input.note ?? ""}`, `Resolve by: ${fmt(before.resolveBy)}`, `Open it: ${adminLink(`/support/${before.kind === "grievance" ? "grievances" : "disputes"}/${input.id}`)}`].join("\n"),
        );
      } catch (e) {
        console.error("escalation email failed", e instanceof Error ? e.message : e);
      }
    }
  }
  return careDetail(db, input.id);
});

const fmt = (d: string | null) =>
  d ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }).format(new Date(d)) : "soon";

const openDispute = os.admin.care.openDispute.use(requireStaff("care.manage")).handler(async ({ input, context }) => {
  const { db, user } = context;
  const r = await db.execute<{ user_id: string; sub_order_no: string; store_name: string; seller_id: string }>(sql`
    select o.user_id, so.sub_order_no, st.name as store_name, st.seller_id from seller_orders so
    join orders o on o.id = so.order_id join stores st on st.id = so.store_id where so.id = ${input.sellerOrderId}`);
  const so = r.rows[0];
  if (!so) throw notFound("Order");
  const open = await db.execute<{ ticket_no: string }>(sql`
    select ticket_no from support_tickets where kind = 'dispute' and seller_order_id = ${input.sellerOrderId} and status in ('open','acknowledged') limit 1`);
  if (open.rows[0]) throw badRequest(`There is already an open dispute on this order: ${open.rows[0].ticket_no}.`);
  const created = await db.transaction(async (tx) => {
    let row: { id: string; ticket_no: string } | undefined;
    for (let i = 0; !row && i < 5; i++) {
      const ins = await tx.execute<{ id: string; ticket_no: string }>(sql`
        insert into support_tickets (ticket_no, user_id, seller_order_id, kind, subject, source, assigned_to, acknowledge_by, resolve_by)
        values (${ticketNumber()}, ${so.user_id}, ${input.sellerOrderId}, 'dispute', ${input.subject}, 'staff', ${user.id},
          now() + make_interval(hours => ${DISPUTE_SLA.ackHours}), now() + make_interval(hours => ${DISPUTE_SLA.resolveHours}))
        on conflict (ticket_no) do nothing returning id, ticket_no`);
      row = ins.rows[0];
    }
    if (!row) throw new Error("Could not allocate a ticket number");
    await tx.execute(sql`
      insert into ticket_messages (ticket_id, author_id, author_role, body) values (${row.id}, ${user.id}, 'staff', ${input.message})`);
    if (input.fromTicketId) {
      await tx.execute(sql`
        insert into ticket_messages (ticket_id, author_id, author_role, body, is_internal)
        values (${input.fromTicketId}, ${user.id}, 'staff', ${`Moved to dispute ${row.ticket_no}.`}, true)`);
      await tx.execute(sql`update support_tickets set status = 'resolved', resolved_at = now(), outcome = ${`Moved to dispute ${row.ticket_no}`}, updated_at = now() where id = ${input.fromTicketId} and status in ('open','acknowledged')`);
    }
    await audit(tx, context, {
      action: "dispute.open",
      entityType: "support_ticket",
      entityId: row.id,
      after: { sellerOrderId: input.sellerOrderId, subOrderNo: so.sub_order_no, fromTicketId: input.fromTicketId ?? null },
    });
    return row;
  });
  await tellComplainant(db, created.id, `Case ${created.ticket_no} opened`, `We've opened a case with ${so.store_name} about order ${so.sub_order_no}: ${input.subject}. You can follow and reply to it in your account.`);
  await tellSeller(db, so.seller_id, `Dispute ${created.ticket_no} on ${so.sub_order_no}`, `${input.subject}. Please reply within ${DISPUTE_SLA.ackHours} hours from Disputes in your seller panel.`, `/disputes/${created.id}`);
  return { id: created.id, ticketNo: created.ticket_no };
});

const message = os.admin.care.message.use(requireStaff("care.manage")).handler(async ({ input, context }) => {
  const { db, user } = context;
  const t = await careDetail(db, input.id);
  if (input.onBehalfOf === "seller" && t.kind !== "dispute") throw badRequest("Only disputes have a shop in the thread.");
  if (input.onBehalfOf && input.internal) throw badRequest("A message on someone's behalf is part of the thread, not an internal note.");
  const role = input.onBehalfOf ?? "staff";
  const body = input.onBehalfOf ? `${input.body}\n\n(Recorded by NEIKart support from a call or message.)` : input.body;
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      insert into ticket_messages (ticket_id, author_id, author_role, body, is_internal)
      values (${input.id}, ${user.id}, ${role}, ${body}, ${input.internal})`);
    await tx.execute(sql`update support_tickets set updated_at = now() where id = ${input.id}`);
    await audit(tx, context, {
      action: input.internal ? "care.note" : "care.message",
      entityType: "support_ticket",
      entityId: input.id,
      after: { internal: input.internal, onBehalfOf: input.onBehalfOf ?? null },
    });
  });
  if (!input.internal && !input.onBehalfOf) {
    await tellComplainant(db, input.id, `New reply on ticket ${t.ticketNo}`, input.body);
    await tellShop(db, input.id, `New message on dispute ${t.ticketNo}`, input.body);
  }
  return careDetail(db, input.id);
});

const disputableOrders = os.admin.care.disputableOrders.use(requireStaff("care.manage")).handler(async ({ input, context }) => {
  const like = `%${input.q}%`;
  const digits = input.q.replace(/\D/g, "");
  const r = await context.db.execute<{ id: string; sub_order_no: string; order_no: string; store_name: string; name: string; status: string; total_paise: string }>(sql`
    select so.id, so.sub_order_no, o.order_no, st.name as store_name, u.name, so.status, so.total_paise
    from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id join users u on u.id = o.user_id
    where o.placed_at is not null and (o.order_no ilike ${like} or so.sub_order_no ilike ${like}
      or (${digits.length >= 6} and u.phone_number like ${`%${digits}%`}))
    order by o.placed_at desc limit 20`);
  return r.rows.map((x) => ({
    sellerOrderId: x.id,
    subOrderNo: x.sub_order_no,
    orderNo: x.order_no,
    storeName: x.store_name,
    customerName: x.name,
    status: x.status as NonNullable<AdminDisputeDetail["orderStatus"]>,
    totalPaise: num(x.total_paise),
  }));
});

// Grievance report export -------------------------------------------------------------------------------------------

const GrievanceParams = z.object({
  status: z.enum(TICKET_STATUSES).optional().catch(undefined),
  sla: z.enum(["all", "due_soon", "overdue", "escalated"]).default("all").catch("all"),
  q: z.string().trim().max(80).optional().catch(undefined),
});

for (const kind of ["grievance", "dispute"] as const) {
  registerExport<z.infer<typeof GrievanceParams>, AdminCareRow>(kind === "grievance" ? "grievances" : "disputes", {
    permission: "care.manage",
    title: kind === "grievance" ? "Grievance report" : "Disputes report",
    description:
      kind === "grievance"
        ? "Every grievance with its ticket number, when it was raised, acknowledged and resolved, against the 48-hour and one-month deadlines."
        : "Every customer–shop dispute with its deadlines and outcome.",
    params: GrievanceParams,
    columns: [
      { header: "Ticket", type: "text", value: (r) => r.ticketNo, width: 16 },
      { header: "Subject", type: "text", value: (r) => r.subject, width: 40 },
      { header: "Customer", type: "text", value: (r) => r.customer?.name ?? "", width: 20 },
      { header: "Order", type: "text", value: (r) => r.order?.subOrderNo ?? "", width: 16 },
      { header: "Status", type: "text", value: (r) => r.status, width: 12 },
      { header: "Raised", type: "datetime", value: (r) => r.createdAt, width: 18 },
      { header: "Acknowledge by", type: "datetime", value: (r) => r.acknowledgeBy, width: 18 },
      { header: "Acknowledged", type: "datetime", value: (r) => r.acknowledgedAt, width: 18 },
      { header: "Resolve by", type: "datetime", value: (r) => r.resolveBy, width: 18 },
      { header: "Resolved", type: "datetime", value: (r) => r.resolvedAt, width: 18 },
      { header: "Escalated", type: "datetime", value: (r) => r.escalatedAt, width: 18 },
      {
        header: "Deadlines met",
        type: "text",
        value: (r) => slaMet(r),
        width: 14,
      },
      { header: "Outcome", type: "text", value: (r) => r.outcome ?? "", width: 40 },
    ],
    rows: (db, p) => careRows(db, { kind, ...p, limit: 200_000 }),
  });
}

/** "Yes" when both deadlines were met (or the running one hasn't passed yet), else which one was missed. */
export function slaMet(r: Pick<AdminCareRow, "acknowledgeBy" | "acknowledgedAt" | "resolveBy" | "resolvedAt">, now = Date.now()): string {
  const late = (due: string | null, done: string | null) => !!due && (done ? new Date(done) > new Date(due) : now > new Date(due).getTime());
  const ack = late(r.acknowledgeBy, r.acknowledgedAt ?? r.resolvedAt);
  const res = late(r.resolveBy, r.resolvedAt);
  return ack && res ? "Both missed" : ack ? "Acknowledgement late" : res ? "Resolution late" : "Yes";
}

// Review moderation extras ------------------------------------------------------------------------------------------

/** Whole-word, case-insensitive match of active review keywords against review text (Postgres regex word bounds). */
const KEYWORD_MATCH = sql`rv.body ~* ('\\m' || regexp_replace(k.keyword::text, '([.^$*+?()\\[\\]{}|\\\\])', '\\\\\\1', 'g') || '\\M')`;

const flagged = os.admin.reviewModeration.flagged.use(requireStaff("care.manage")).handler(async ({ context }) => {
  const r = await context.db.execute<{
    review_id: string; rating: number; body: string; author_name: string; status: "published" | "hidden" | "reported";
    seller_reply: string | null; product_id: string; slug: string; title: string; store_name: string; matched: string[]; created_at: Date;
  }>(sql`
    select rv.id as review_id, rv.rating, rv.body, rv.author_name, rv.status, rv.seller_reply, p.id as product_id, p.slug, p.title,
      st.name as store_name, array_agg(distinct k.keyword::text) as matched, rv.created_at
    from reviews rv join prohibited_keywords k on k.scope = 'review' and k.is_active and ${KEYWORD_MATCH}
    join products p on p.id = rv.product_id join stores st on st.id = p.store_id
    where rv.status <> 'hidden'
    group by rv.id, p.id, st.name order by rv.created_at desc limit 200`);
  return {
    items: r.rows.map((x) => ({
      reviewId: x.review_id,
      rating: Number(x.rating),
      body: x.body,
      authorName: x.author_name,
      status: x.status,
      sellerReply: x.seller_reply,
      product: { id: x.product_id, slug: x.slug, title: x.title },
      storeName: x.store_name,
      matched: x.matched,
      createdAt: iso(x.created_at),
    })),
  };
});

async function keywordRows(db: Exec, id?: string) {
  const r = await db.execute<{ id: string; keyword: string; reason: string | null; is_active: boolean; matches: number; created_at: Date }>(sql`
    select k.id, k.keyword::text as keyword, k.reason, k.is_active, k.created_at,
      (select count(*)::int from reviews rv where rv.status <> 'hidden' and ${KEYWORD_MATCH}) as matches
    from prohibited_keywords k where k.scope = 'review' ${id ? sql`and k.id = ${id}` : sql``} order by k.keyword`);
  return r.rows.map((k) => ({ id: k.id, keyword: k.keyword, reason: k.reason, isActive: k.is_active, matches: k.matches, createdAt: iso(k.created_at) }));
}

const keywords = os.admin.reviewModeration.keywords.use(requireStaff("care.manage")).handler(({ context }) => keywordRows(context.db));

const addKeyword = os.admin.reviewModeration.addKeyword.use(requireStaff("care.manage")).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const r = await tx.execute<{ id: string }>(sql`
      insert into prohibited_keywords (keyword, scope, reason, created_by) values (${input.keyword.toLowerCase()}, 'review', ${input.reason || null}, ${context.user.id})
      on conflict (keyword, scope) do update set is_active = true, reason = coalesce(excluded.reason, prohibited_keywords.reason)
      returning id`);
    const id = r.rows[0]!.id;
    await audit(tx, context, { action: "review.keyword_add", entityType: "review_keyword", entityId: id, after: { keyword: input.keyword } });
    return (await keywordRows(tx, id))[0]!;
  });
});

const removeKeyword = os.admin.reviewModeration.removeKeyword.use(requireStaff("care.manage")).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const r = await tx.execute<{ keyword: string }>(sql`
      delete from prohibited_keywords where id = ${input.id} and scope = 'review' returning keyword::text as keyword`);
    if (!r.rows[0]) throw notFound("Keyword");
    await audit(tx, context, { action: "review.keyword_remove", entityType: "review_keyword", entityId: input.id, before: { keyword: r.rows[0].keyword } });
    return { ok: true as const };
  });
});

const setHidden = os.admin.reviewModeration.setHidden.use(requireStaff("care.manage")).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const r = await tx.execute<{ status: "published" | "hidden" | "reported"; product_id: string }>(sql`
      select status, product_id from reviews where id = ${input.reviewId} for update`);
    const rv = r.rows[0];
    if (!rv) throw notFound("Review");
    const next = input.hidden ? "hidden" : "published";
    if (rv.status !== next) {
      await tx.execute(sql`update reviews set status = ${next} where id = ${input.reviewId}`);
      await tx.execute(sql`
        update review_reports set status = ${input.hidden ? "upheld" : "dismissed"}, decided_by = ${context.user.id}, decided_at = now(), decision_note = ${input.reason}
        where review_id = ${input.reviewId} and status = 'open'`);
      await audit(tx, context, {
        action: input.hidden ? "review.hide" : "review.show",
        entityType: "review",
        entityId: input.reviewId,
        before: { status: rv.status },
        after: { status: next },
        reason: input.reason,
      });
      await refreshRatings(tx, rv.product_id);
    }
    return { status: next as "published" | "hidden" };
  });
});

export const careAdminRouter = {
  care: { queue, list, detail, action, openDispute, message, disputableOrders },
  reviewModeration: { flagged, keywords, addKeyword, removeKeyword, setHidden },
};

export { DISPUTE_OUTCOMES };

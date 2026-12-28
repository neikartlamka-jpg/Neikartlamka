import { sql } from "drizzle-orm";
import { TICKET_STATUS_LABEL, TICKET_STATUSES, type AdminTicketDetail, type TicketStatus } from "@toumun/contracts";
import type { Db } from "../../db";
import { env } from "../../env";
import { sendEmail } from "../../lib/notify";
import { maskEmail, maskPhone } from "../../lib/pii";
import { badRequest, notFound, os, requireStaff } from "../../orpc";
import { audit, iso, isoOrNull } from "./audit";

type Row = {
  id: string; ticket_no: string; subject: string; kind: "help" | "grievance" | "dispute"; status: TicketStatus; source: string;
  acknowledged_at: Date | null; escalated_at: Date | null; resolved_at: Date | null;
  user_id: string | null; user_name: string | null; phone_number: string | null; email: string | null;
  order_id: string | null; order_no: string | null; sub_order_no: string | null;
  preview: string | null; message_count: number; acknowledge_by: Date | null; resolve_by: Date | null; created_at: Date; updated_at: Date;
};

const realEmail = (email: string | null | undefined) => (email && !email.endsWith(".invalid") && !email.includes("@phone.") ? email : null);

const toRow = (t: Row) => {
  const now = Date.now();
  const overdue =
    (t.status === "open" && !!t.acknowledge_by && new Date(t.acknowledge_by).getTime() < now) ||
    ((t.status === "open" || t.status === "acknowledged") && !!t.resolve_by && new Date(t.resolve_by).getTime() < now);
  return {
    id: t.id,
    ticketNo: t.ticket_no,
    subject: t.subject,
    kind: t.kind,
    status: t.status,
    // Masked by default; the full value is a logged Reveal on the customer page.
    customer: t.user_id ? { id: t.user_id, name: t.user_name ?? "", phone: maskPhone(t.phone_number), email: maskEmail(realEmail(t.email)) } : null,
    order: t.order_id && t.order_no && t.sub_order_no ? { id: t.order_id, orderNo: t.order_no, subOrderNo: t.sub_order_no } : null,
    preview: (t.preview ?? "").slice(0, 160),
    messageCount: t.message_count,
    acknowledgeBy: isoOrNull(t.acknowledge_by),
    resolveBy: isoOrNull(t.resolve_by),
    overdue,
    source: t.source,
    acknowledgedAt: isoOrNull(t.acknowledged_at),
    escalatedAt: isoOrNull(t.escalated_at),
    resolvedAt: isoOrNull(t.resolved_at),
    createdAt: iso(t.created_at),
    updatedAt: iso(t.updated_at),
  };
};

const SELECT = sql`
  select t.id, t.ticket_no, t.subject, t.kind, t.status, t.source, t.acknowledged_at, t.escalated_at, t.resolved_at, t.user_id, u.name as user_name, u.phone_number, u.email,
    o.id as order_id, o.order_no, so.sub_order_no, t.acknowledge_by, t.resolve_by, t.created_at, t.updated_at,
    (select m.body from ticket_messages m where m.ticket_id = t.id and not m.is_internal order by m.created_at limit 1) as preview,
    (select count(*)::int from ticket_messages m where m.ticket_id = t.id) as message_count
  from support_tickets t left join users u on u.id = t.user_id
  left join seller_orders so on so.id = t.seller_order_id left join orders o on o.id = so.order_id`;

async function detail(db: Db, id: string): Promise<AdminTicketDetail> {
  const r = await db.execute<Row>(sql`${SELECT} where t.id = ${id}`);
  const t = r.rows[0];
  if (!t) throw notFound("Ticket");
  const m = await db.execute<{ id: string; body: string; is_internal: boolean; author_id: string | null; author_role: string | null; author: string | null; created_at: Date }>(sql`
    select m.id, m.body, m.is_internal, m.author_id, m.author_role, u.name as author, m.created_at
    from ticket_messages m left join users u on u.id = m.author_id where m.ticket_id = ${id} order by m.created_at`);
  return {
    ...toRow(t),
    messages: m.rows.map((x) => ({
      id: x.id,
      body: x.body,
      isInternal: x.is_internal,
      fromSupport: x.author_role ? x.author_role === "staff" || x.author_role === "system" : x.author_id !== t.user_id,
      authorRole: (x.author_role as AdminTicketDetail["messages"][number]["authorRole"]) ?? null,
      author: x.author ?? "NEIKart support",
      createdAt: iso(x.created_at),
    })),
  };
}

const supportTickets = os.admin.supportTickets.use(requireStaff("care.manage")).handler(async ({ input, context }) => {
  const { db } = context;
  const q = input.q ? `%${input.q}%` : null;
  const r = await db.execute<Row>(sql`${SELECT}
    where (${input.status ?? null}::text is null or t.status = ${input.status ?? null})
      and (${input.kind ?? null}::text is null or t.kind = ${input.kind ?? null})
      and (${q}::text is null or t.ticket_no ilike ${q} or t.subject ilike ${q} or u.name ilike ${q} or u.phone_number ilike ${q} or o.order_no ilike ${q})
    order by case t.status when 'open' then 0 when 'acknowledged' then 1 else 2 end, t.created_at desc limit 300`);
  const c = await db.execute<{ status: TicketStatus; n: number }>(sql`
    select status, count(*)::int as n from support_tickets where (${input.kind ?? null}::text is null or kind = ${input.kind ?? null}) group by status`);
  const counts = Object.fromEntries(TICKET_STATUSES.map((s) => [s, c.rows.find((x) => x.status === s)?.n ?? 0])) as Record<TicketStatus, number>;
  return { items: r.rows.map(toRow), counts };
});

const supportTicket = os.admin.supportTicket.use(requireStaff("care.manage")).handler(({ input, context }) => detail(context.db, input.id));

/** Moves a ticket along open → acknowledged → resolved → closed (a resolved ticket may be reopened) and/or adds a reply. */
const NEXT: Record<TicketStatus, TicketStatus[]> = {
  open: ["acknowledged", "resolved", "closed"],
  acknowledged: ["resolved", "closed", "open"],
  resolved: ["closed", "open"],
  closed: ["open"],
};

const supportTicketUpdate = os.admin.supportTicketUpdate.use(requireStaff("care.manage")).handler(async ({ input, context }) => {
  const { db, user } = context;
  if (!input.status && !input.message) throw badRequest("Choose a new status or write a reply.");
  const before = await detail(db, input.id);
  await db.transaction(async (tx) => {
    if (input.status && input.status !== before.status) {
      if (!NEXT[before.status].includes(input.status)) throw badRequest(`A ${before.status} ticket can't move to ${input.status}.`);
      // Stamp the SLA moments (grievance report: acknowledged within 48 hours, resolved within a month).
      await tx.execute(sql`
        update support_tickets set status = ${input.status}, updated_at = now(),
          acknowledged_at = case when ${input.status} in ('acknowledged','resolved','closed') then coalesce(acknowledged_at, now()) else acknowledged_at end,
          resolved_at = case when ${input.status} in ('resolved','closed') then coalesce(resolved_at, now()) when ${input.status} = 'open' then null else resolved_at end
        where id = ${input.id}`);
      await audit(tx, context, { action: "support.status", entityType: "support_ticket", entityId: input.id, before: { status: before.status }, after: { status: input.status } });
    }
    if (input.message) {
      await tx.execute(sql`insert into ticket_messages (ticket_id, author_id, author_role, body, is_internal) values (${input.id}, ${user.id}, 'staff', ${input.message}, ${input.internal})`);
      if (!input.status) await tx.execute(sql`update support_tickets set updated_at = now() where id = ${input.id}`);
    }
  });

  // Tell the customer (bell + email) about a reply or a status change they can see.
  const statusChanged = input.status && input.status !== before.status;
  const visibleReply = input.message && !input.internal;
  if (before.customer && (statusChanged || visibleReply)) {
    const title = statusChanged ? `Ticket ${before.ticketNo}: ${TICKET_STATUS_LABEL[input.status!]}` : `New reply on ticket ${before.ticketNo}`;
    const body = visibleReply ? input.message! : `Your ticket "${before.subject}" is now ${TICKET_STATUS_LABEL[input.status!].toLowerCase()}.`;
    await db.execute(sql`
      insert into notifications (user_id, channel, template_code, title, body, href, status)
      values (${before.customer.id}, 'inapp', 'support.update', ${title}, ${body}, '/account/support', 'sent')`);
    if (before.customer.email) {
      try {
        await sendEmail(before.customer.email, title, `${body}\n\nSee your ticket: ${env.WEB_URL}/account/support`);
      } catch (e) {
        console.error("support reply email failed", e);
      }
    }
  }
  return detail(db, input.id);
});

export const supportAdminRouter = { supportTickets, supportTicket, supportTicketUpdate };

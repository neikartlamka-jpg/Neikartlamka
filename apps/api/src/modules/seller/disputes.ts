/**
 * Seller panel "Disputes" (phase2plan.md 4.5): the shop's side of a dispute thread (customer / shop / support, with
 * evidence photos and the SLA clock), and the questions this member sent NEIKart from Help.
 *
 * Tenant isolation: a dispute is visible only when its seller order belongs to the member's own shop
 * (context.sellerId, resolved from seller_members on every call); "mine" is only the member's own tickets.
 * Internal staff notes are never returned. Disputes: shop members whose role can open orders (owner, manager,
 * packer), the same people who can see that order and its return photos. Own questions: any member.
 */
import { ORPCError } from "@orpc/server";
import { sql, type SQL } from "drizzle-orm";
import {
  MAX_DISPUTE_REPLY_PHOTOS,
  sellerCan as roleCan,
  type SellerCaseDetail,
  type SellerCaseMessage,
  type SellerCaseRow,
  type TicketStatus,
} from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { badRequest, notFound, os, requireSeller, type Context } from "../../orpc";
import { audit } from "../admin/audit";
import { careClock } from "../admin/care";

type Exec = Db | Tx;
type Kind = SellerCaseRow["kind"];
type Role = SellerCaseMessage["authorRole"];

type CaseDb = {
  id: string;
  ticket_no: string;
  kind: Kind;
  subject: string;
  status: TicketStatus;
  user_id: string | null;
  seller_order_id: string | null;
  sub_order_no: string | null;
  acknowledge_by: Date | null;
  resolve_by: Date | null;
  acknowledged_at: Date | null;
  outcome: string | null;
  message_count: number;
  photo_count: number;
  last_message_at: Date | null;
  last_role: string | null;
  shop_replied: boolean;
  created_at: Date;
};

/** Disputes about this shop's orders. */
const SHOP = (sellerId: string) => sql`(t.kind = 'dispute' and exists (
  select 1 from seller_orders dso join stores dst on dst.id = dso.store_id
  where dso.id = t.seller_order_id and dst.seller_id = ${sellerId}))`;
/** This member's own questions and complaints. */
const MINE = (userId: string) => sql`(t.kind in ('help','grievance') and t.user_id = ${userId})`;
type Member = { sellerId: string; sellerRole: string; user: { id: string } };
const seesDisputes = (c: Member) => roleCan(c.sellerRole, "orders");
/** Everything this member may open: the shop's disputes (order roles only) and their own tickets. */
const EITHER = (c: Member) => (seesDisputes(c) ? sql`(${SHOP(c.sellerId)} or ${MINE(c.user.id)})` : MINE(c.user.id));

const OPEN = sql`t.status in ('open','acknowledged')`;

const SELECT = sql`
  select t.id, t.ticket_no, t.kind, t.subject, t.status, t.user_id, t.seller_order_id, so.sub_order_no,
    t.acknowledge_by, t.resolve_by, t.acknowledged_at, t.outcome, t.created_at,
    (select count(*)::int from ticket_messages m where m.ticket_id = t.id and not m.is_internal) as message_count,
    (select max(m.created_at) from ticket_messages m where m.ticket_id = t.id and not m.is_internal) as last_message_at,
    (select coalesce(m.author_role, case when m.author_id = t.user_id then 'customer' else 'staff' end)
       from ticket_messages m where m.ticket_id = t.id and not m.is_internal order by m.created_at desc limit 1) as last_role,
    exists (select 1 from ticket_messages m where m.ticket_id = t.id and m.author_role = 'seller' and not m.is_internal) as shop_replied,
    case when t.kind = 'dispute' then (select count(*)::int from media md
      where md.owner_type = 'return' and md.owner_id = t.seller_order_id and md.status <> 'hidden'
        and (md.uploaded_by = t.user_id or exists (select 1 from ticket_messages m where m.ticket_id = t.id and m.media_ids @> jsonb_build_array(md.id::text))))
      else 0 end as photo_count
  from support_tickets t left join seller_orders so on so.id = t.seller_order_id`;

/**
 * The deadline the shop should care about. Disputes: "reply by" (acknowledge_by, the shop has a day) until the shop
 * has answered, then "NEIKart decides by" (resolve_by). Own tickets: support's acknowledge / resolve clock.
 */
export function shopClock(t: Pick<CaseDb, "kind" | "status" | "acknowledge_by" | "resolve_by" | "acknowledged_at" | "shop_replied">, now = Date.now()) {
  if (t.kind !== "dispute") {
    const c = careClock(t, now);
    const dueAt = c.clock === "ack" ? t.acknowledge_by : c.clock === "resolve" ? t.resolve_by : null;
    return { clock: c.clock, dueAt: dueAt ? new Date(dueAt).toISOString() : null, minutesLeft: c.minutesLeft };
  }
  if (t.status === "resolved" || t.status === "closed") return { clock: null, dueAt: null, minutesLeft: null };
  const due = t.shop_replied ? t.resolve_by : t.acknowledge_by;
  return {
    clock: (t.shop_replied ? "resolve" : "ack") as "ack" | "resolve",
    dueAt: due ? new Date(due).toISOString() : null,
    minutesLeft: due ? Math.floor((new Date(due).getTime() - now) / 60_000) : null,
  };
}

const isOpen = (s: TicketStatus) => s === "open" || s === "acknowledged";

const toRow = (t: CaseDb): SellerCaseRow => ({
  id: t.id,
  ticketNo: t.ticket_no,
  kind: t.kind,
  subject: t.subject,
  status: t.status,
  ...shopClock(t),
  needsReply: t.kind === "dispute" && isOpen(t.status) && t.last_role !== "seller",
  // Own tickets may be about another shop's order: only the number is shown, never a link into this shop's orders.
  order: t.kind === "dispute" && t.seller_order_id && t.sub_order_no ? { sellerOrderId: t.seller_order_id, subOrderNo: t.sub_order_no } : null,
  outcome: t.outcome,
  messageCount: t.message_count,
  photoCount: t.photo_count,
  lastMessageAt: t.last_message_at ? new Date(t.last_message_at).toISOString() : null,
  createdAt: new Date(t.created_at).toISOString(),
});

async function findCase(db: Exec, c: Member, id: string, lock = false): Promise<CaseDb> {
  const r = await db.execute<CaseDb>(sql`${SELECT} where t.id = ${id} and ${EITHER(c)}${lock ? sql` for update of t` : sql``}`);
  const t = r.rows[0];
  if (!t) throw notFound("Case");
  return t;
}

async function caseDetail(db: Exec, c: Member, id: string): Promise<SellerCaseDetail> {
  const t = await findCase(db, c, id);
  const m = await db.execute<{ id: string; body: string; author_id: string | null; author_role: string | null; media_ids: string[] | null; created_at: Date; member_name: string | null }>(sql`
    select m.id, m.body, m.author_id, m.author_role, m.media_ids, m.created_at,
      (select coalesce(nullif(trim(u.name), ''), 'Shop staff') from seller_members sm join users u on u.id = sm.user_id
        where sm.user_id = m.author_id and sm.seller_id = ${c.sellerId}) as member_name
    from ticket_messages m where m.ticket_id = ${id} and not m.is_internal order by m.created_at`);
  const attached = m.rows.flatMap((x) => x.media_ids ?? []);
  const photos =
    t.kind === "dispute" && t.seller_order_id
      ? (
          // The customer's return photos, plus photos sent with a reply (a shop's upload shows only once it is sent).
          await db.execute<{ id: string }>(sql`
            select id from media where owner_type = 'return' and status <> 'hidden'
              and ((owner_id = ${t.seller_order_id}::uuid and uploaded_by = ${t.user_id}::uuid) or id = any(${`{${attached.join(",")}}`}::uuid[]))
            order by created_at limit 40`)
        ).rows.map((x) => x.id)
      : [];
  const attachedSet = new Set(attached);
  const open = isOpen(t.status);
  return {
    ...toRow(t),
    messages: m.rows.map((x, i): SellerCaseMessage => {
      const role = (x.author_role ?? (x.author_id && x.author_id === t.user_id ? "customer" : "staff")) as Role;
      const own = new Set(x.media_ids ?? []);
      return {
        id: x.id,
        body: x.body,
        authorRole: role,
        authorName: role === "seller" ? x.member_name : null,
        mine: !!x.author_id && x.author_id === c.user.id,
        // Order evidence (the customer's return photos) shows on the first message; photos sent with a reply show on it.
        photos: photos.filter((p) => own.has(p) || (i === 0 && !attachedSet.has(p))).map((p) => ({ id: p })),
        createdAt: new Date(x.created_at).toISOString(),
      };
    }),
    canReply: t.kind === "dispute" ? open : t.status !== "closed",
    canAttach: t.kind === "dispute" && open,
  };
}

const list = os.seller.disputes.list.use(requireSeller).handler(async ({ input, context }) => {
  const { db } = context;
  if (input.tab === "disputes" && !seesDisputes(context))
    throw new ORPCError("FORBIDDEN", { message: "Your role in this shop can't open disputes. Ask the shop owner." });
  const scope = input.tab === "disputes" ? SHOP(context.sellerId) : MINE(context.user.id);
  const show: SQL = input.show === "open" ? sql`and ${OPEN}` : input.show === "done" ? sql`and not ${OPEN}` : sql``;
  const due = sql`(case when not ${OPEN} then null when t.kind = 'dispute' then
    (case when exists (select 1 from ticket_messages m where m.ticket_id = t.id and m.author_role = 'seller') then t.resolve_by else t.acknowledge_by end)
    when t.status = 'acknowledged' or t.acknowledged_at is not null then t.resolve_by else t.acknowledge_by end)`;
  const [rows, counts] = await Promise.all([
    db.execute<CaseDb>(sql`${SELECT} where ${scope} ${show}
      order by case when ${OPEN} then 0 else 1 end, ${due} asc nulls last, t.created_at desc limit 200`),
    db.execute<{ disputes_open: number; needs_reply: number; mine_open: number }>(sql`
      select
        count(*) filter (where ${SHOP(context.sellerId)} and ${OPEN})::int as disputes_open,
        count(*) filter (where ${SHOP(context.sellerId)} and ${OPEN} and coalesce((
          select coalesce(m.author_role, case when m.author_id = t.user_id then 'customer' else 'staff' end)
          from ticket_messages m where m.ticket_id = t.id and not m.is_internal order by m.created_at desc limit 1), '') <> 'seller')::int as needs_reply,
        count(*) filter (where ${MINE(context.user.id)} and ${OPEN})::int as mine_open
      from support_tickets t where ${EITHER(context)}`),
  ]);
  const c = counts.rows[0];
  return {
    items: rows.rows.map(toRow),
    counts: { disputesOpen: c?.disputes_open ?? 0, needsReply: c?.needs_reply ?? 0, mineOpen: c?.mine_open ?? 0 },
  };
});

const detail = os.seller.disputes.detail.use(requireSeller).handler(({ input, context }) => caseDetail(context.db, context, input.id));

const actor = (c: Pick<Context, "ip" | "requestId"> & { user: { id: string }; sellerRole: string }) => ({
  user: c.user,
  adminRole: `seller:${c.sellerRole}`,
  ip: c.ip,
  requestId: c.requestId,
});

const reply = os.seller.disputes.reply.use(requireSeller).handler(async ({ input, context }) => {
  const { db, user } = context;
  const mediaIds = [...new Set(input.mediaIds)];
  const t = await db.transaction(async (tx) => {
    const t = await findCase(tx, context, input.id, true);
    if (t.kind === "dispute" && !isOpen(t.status))
      throw badRequest("This dispute has been decided. If you disagree, write to NEIKart from Help.");
    if (t.kind !== "dispute" && t.status === "closed") throw badRequest("This ticket is closed. Please write to us again from Help.");
    if (mediaIds.length) {
      if (t.kind !== "dispute" || !t.seller_order_id) throw badRequest("Photos can be added only to a dispute.");
      if (mediaIds.length > MAX_DISPUTE_REPLY_PHOTOS) throw badRequest(`Add up to ${MAX_DISPUTE_REPLY_PHOTOS} photos.`);
      // Only photos this person uploaded for this order and hasn't already sent.
      const ok = await tx.execute<{ id: string }>(sql`
        select md.id from media md
        where md.id = any(${`{${mediaIds.join(",")}}`}::uuid[]) and md.owner_type = 'return' and md.owner_id = ${t.seller_order_id}
          and md.uploaded_by = ${user.id} and md.status = 'ready'
          and not exists (select 1 from ticket_messages m where m.ticket_id = ${t.id} and m.media_ids @> jsonb_build_array(md.id::text))`);
      if (ok.rows.length !== mediaIds.length) throw badRequest("One of the photos couldn't be attached. Upload it again.");
    }
    await tx.execute(sql`
      insert into ticket_messages (ticket_id, author_id, author_role, body, media_ids)
      values (${t.id}, ${user.id}, ${t.kind === "dispute" ? "seller" : "customer"}, ${input.message}, ${JSON.stringify(mediaIds)}::jsonb)`);
    // A reply on one's own resolved ticket reopens it (as in the customer's account).
    await tx.execute(sql`
      update support_tickets set status = case when kind <> 'dispute' and status = 'resolved' then 'open' else status end, updated_at = now()
      where id = ${t.id}`);
    await audit(tx, actor(context), {
      action: t.kind === "dispute" ? "dispute.shop_reply" : "support.reply",
      entityType: "support_ticket",
      entityId: t.id,
      before: { status: t.status },
      after: { photos: mediaIds.length },
    });
    return t;
  });
  // The customer follows the case in their account. Never fails the reply.
  if (t.kind === "dispute" && t.user_id) {
    try {
      await db.execute(sql`
        insert into notifications (user_id, channel, template_code, title, body, href, status)
        values (${t.user_id}, 'inapp', 'support.update', ${`The shop replied on case ${t.ticket_no}`},
          ${`There's a new reply on "${t.subject}". Open the case to read it.`}, '/account/support', 'sent')`);
    } catch (e) {
      console.error("dispute shop reply notify failed", e instanceof Error ? e.message : e);
    }
  }
  return caseDetail(db, context, input.id);
});

export const sellerDisputesRouter = { list, detail, reply };

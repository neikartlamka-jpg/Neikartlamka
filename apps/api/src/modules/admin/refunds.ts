import { sql } from "drizzle-orm";
import { REFUND_STATUSES, type AdminRefundRow, type RefundStatus } from "@toumun/contracts";
import type { Db } from "../../db";
import { notifyRefundDecided } from "../../lib/order-alerts";
import { os, requireStaff } from "../../orpc";
import { iso, isoOrNull, num } from "./audit";
import { applyRefundDecision, checkQueueDecision, closeRefundApproval, REFUND_APPROVAL_KIND } from "./refund-rules";

type RefundDb = {
  id: string; seller_order_id: string; amount_paise: string; status: RefundStatus; method: string; reason: string; order_id: string;
  order_no: string; sub_order_no: string; store_name: string; customer_name: string; provider_refund_id: string | null;
  decision_note: string | null; decided_at: Date | null; decided_by_name: string | null; created_at: Date; updated_at: Date;
  initiated_by_name: string | null; approval_id: string | null;
};

const SELECT = sql`
  select rf.id, rf.seller_order_id, rf.amount_paise, rf.status, rf.method, rf.reason, o.id as order_id, o.order_no, so.sub_order_no,
    st.name as store_name, o.address->>'name' as customer_name, rf.provider_refund_id, rf.decision_note, rf.decided_at,
    du.name as decided_by_name, rf.created_at, rf.updated_at, iu.name as initiated_by_name,
    (select ar.id from approval_requests ar where ar.entity_type = 'refund' and ar.entity_id = rf.id::text order by ar.requested_at desc limit 1) as approval_id
  from refunds rf join seller_orders so on so.id = rf.seller_order_id join orders o on o.id = so.order_id
  join stores st on st.id = so.store_id left join users du on du.id = rf.decided_by left join users iu on iu.id = rf.initiated_by`;

const toRow = (x: RefundDb): AdminRefundRow => ({
  id: x.id,
  amountPaise: num(x.amount_paise),
  status: x.status,
  method: x.method,
  reason: x.reason,
  orderId: x.order_id,
  orderNo: x.order_no,
  subOrderNo: x.sub_order_no,
  storeName: x.store_name,
  customerName: x.customer_name,
  providerRefundId: x.provider_refund_id,
  decisionNote: x.decision_note,
  decidedAt: isoOrNull(x.decided_at),
  decidedBy: x.decided_by_name,
  initiatedBy: x.initiated_by_name,
  approvalId: x.approval_id,
  createdAt: iso(x.created_at),
  updatedAt: iso(x.updated_at),
});

/**
 * A refund above the limit whose approval request was rejected in the approvals inbox is closed as rejected here too,
 * with the approver's reason, so the queue and the inbox never disagree.
 */
export async function syncRejectedRefundApprovals(db: Db) {
  await db.execute(sql`
    update refunds rf set status = 'rejected', decided_by = ar.decided_by, decided_at = coalesce(ar.decided_at, now()),
      decision_note = coalesce(ar.decision_note, case ar.status when 'expired' then 'The approval request expired.' else 'The approval request was withdrawn.' end),
      updated_at = now()
    from approval_requests ar
    where ar.kind = ${REFUND_APPROVAL_KIND} and ar.entity_type = 'refund' and ar.entity_id = rf.id::text
      and ar.status in ('rejected', 'cancelled', 'expired')
      and rf.status = 'awaiting_approval'`);
}

async function loadRefund(db: Db, id: string) {
  const r = await db.execute<RefundDb>(sql`${SELECT} where rf.id = ${id}`);
  return r.rows[0];
}

const refunds = os.admin.refunds.use(requireStaff(["orders.view", "refunds.approve"])).handler(async ({ input, context }) => {
  const { db } = context;
  await syncRejectedRefundApprovals(db);
  const r = await db.execute<RefundDb>(sql`
    ${SELECT}
    where (${input.status ?? null}::text is null or rf.status = ${input.status ?? null})
    order by (rf.status = 'awaiting_approval') desc, rf.created_at desc limit 300`);
  const c = await db.execute<{ status: RefundStatus; n: number; amount: string }>(sql`
    select status, count(*)::int as n, coalesce(sum(amount_paise), 0) as amount from refunds group by status`);
  const counts = Object.fromEntries(REFUND_STATUSES.map((s) => [s, c.rows.find((x) => x.status === s)?.n ?? 0])) as Record<RefundStatus, number>;
  return {
    items: r.rows.map(toRow),
    counts,
    pendingPaise: num(c.rows.find((x) => x.status === "pending")?.amount),
    awaitingPaise: num(c.rows.find((x) => x.status === "awaiting_approval")?.amount),
  };
});

/**
 * Admin decision on a refund outside the automatic rules (phase1plan.md 9.3). Approve moves it to
 * `pending`, which the worker's sendPendingRefunds job sends; reject closes it with a reason the
 * customer sees. Both are audited.
 */
const refundDecision = os.admin.refundDecision.use(requireStaff(["refunds.create", "refunds.approve"])).handler(async ({ input, context }) => {
  const { db } = context;
  const note = input.note?.trim() || null;
  const decided = await db.transaction(async (tx) => {
    // Support may approve up to the owner's limit (₹2,000 by default); above it finance or an admin decides, and
    // never the person who raised it (lib/approvals.ts rules, shared with the approvals inbox).
    await checkQueueDecision(tx, { id: input.id, decision: input.decision, actor: context });
    const { before } = await applyRefundDecision(tx, { id: input.id, decision: input.decision, note, actor: context });
    await closeRefundApproval(tx, input.id, input.decision, context, note);
    return before;
  });
  await notifyRefundDecided(db, decided.seller_order_id, input.decision, Number(decided.amount_paise), note);
  return toRow((await loadRefund(db, input.id))!);
});

export const refundsAdminRouter = { refunds, refundDecision };

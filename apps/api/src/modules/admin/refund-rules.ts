/**
 * Refund rules shared by the order page, the refund queue (/refunds) and the approvals inbox (phase2plan.md 3, 4.4,
 * 4.5; phase1plan.md 9.3):
 *  - a staff refund up to the owner's limit (₹2,000 by default) goes out at once (refunds.create);
 *  - above it, the refund waits as `awaiting_approval` with an approval request (kind `refund_over_limit`) that a
 *    second person with refunds.approve (or approvals.decide) must approve — never the person who asked;
 *  - refunds created by the system outside the automatic rules (returns, cancellations after packing by the shop)
 *    wait in the queue; support may approve them up to the limit, finance or an admin above it.
 * Every decision is audited and runs in one transaction.
 */
import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { can } from "@toumun/auth";
import type { Tx } from "../../db";
import { getApprovalLimits, registerApprovalKind, requestApproval } from "../../lib/approvals";
import { badRequest, conflict, notFound } from "../../orpc";
import { closeAfterRefund, reverseOrderEntry } from "../orders/returns";
import { audit, type AdminActor } from "./audit";

export const REFUND_APPROVAL_KIND = "refund_over_limit";

/** "₹2,000" (Indian grouping, paise only when there are some). */
export const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

type RefundLock = {
  status: string;
  seller_order_id: string;
  amount_paise: string;
  payment_id: string | null;
  reason: string;
  initiated_by: string | null;
  sub_order_no: string;
};

/**
 * Approves or rejects a refund waiting for approval. Approve: online → `pending` (the worker sends it through
 * Cashfree); cash on delivery → `processed` with the transfer reference as the note, and the money entry is
 * reversed. Reject: closed with the reason the customer sees.
 */
export async function applyRefundDecision(
  tx: Tx,
  input: { id: string; decision: "approve" | "reject"; note: string | null; actor: AdminActor },
): Promise<{ before: RefundLock; to: "pending" | "processed" | "rejected" }> {
  const r = await tx.execute<RefundLock>(sql`
    select rf.status, rf.seller_order_id, rf.amount_paise, rf.payment_id, rf.reason, rf.initiated_by, so.sub_order_no
    from refunds rf join seller_orders so on so.id = rf.seller_order_id where rf.id = ${input.id} for update of rf`);
  const before = r.rows[0];
  if (!before) throw notFound("Refund");
  if (before.status !== "awaiting_approval") throw conflict("This refund isn't waiting for approval any more. Refresh the page.");
  const note = input.note?.trim() || null;
  if (input.decision === "reject" && (!note || note.length < 3)) throw badRequest("Write the reason. The customer sees it.");
  const manual = before.payment_id === null;
  if (manual && input.decision === "approve" && (!note || note.length < 3))
    throw badRequest("Send the money to the customer's UPI ID first, then enter the transfer reference here.");
  const to = input.decision === "approve" ? (manual ? "processed" : "pending") : "rejected";
  await tx.execute(sql`
    update refunds set status = ${to}, decided_by = ${input.actor.user.id}, decided_at = now(), decision_note = ${note}, updated_at = now()
    where id = ${input.id}`);
  await audit(tx, input.actor, {
    action: `refund.${input.decision}`,
    entityType: "refund",
    entityId: input.id,
    before: { status: before.status },
    after: { status: to, amountPaise: Number(before.amount_paise) },
    reason: note,
  });
  if (manual && to === "processed") {
    await reverseOrderEntry(tx, {
      refundId: input.id,
      sourceKey: `cod_collect:${before.seller_order_id}`,
      reason: before.reason,
      amountPaise: Number(before.amount_paise),
    });
    await closeAfterRefund(tx, before.seller_order_id);
  }
  return { before, to };
}

/** The approval request behind a refund, if one was made (latest first). */
export async function refundApproval(tx: Tx, refundId: string) {
  const r = await tx.execute<{ id: string; status: string; requested_by: string }>(sql`
    select id, status, requested_by from approval_requests
    where kind = ${REFUND_APPROVAL_KIND} and entity_type = 'refund' and entity_id = ${refundId}
    order by requested_at desc limit 1 for update`);
  return r.rows[0] ?? null;
}

/**
 * The queue's checks before a decision (admin.refundDecision): above the limit only refunds.approve; a refund a staff
 * member raised above the limit can't be approved by that same person; a linked approval request is closed with it.
 */
export async function checkQueueDecision(
  tx: Tx,
  input: { id: string; decision: "approve" | "reject"; actor: AdminActor },
): Promise<void> {
  const r = await tx.execute<{ amount_paise: string; initiated_by: string | null; status: string }>(sql`
    select amount_paise, initiated_by, status from refunds where id = ${input.id}`);
  const rf = r.rows[0];
  if (!rf) throw notFound("Refund");
  const { refundSelfLimitPaise } = await getApprovalLimits(tx);
  const over = Number(rf.amount_paise) > refundSelfLimitPaise;
  if (input.decision === "approve" && over && !can(input.actor.adminRole, "refunds.approve"))
    throw new ORPCError("FORBIDDEN", {
      message: `Refunds above ${rupees(refundSelfLimitPaise)} need finance or an admin to approve. Ask one of them.`,
    });
  const appr = await refundApproval(tx, input.id);
  // A second person already said no in the approvals inbox (or the request was withdrawn): the queue can't overrule it.
  if (input.decision === "approve" && appr && (appr.status === "rejected" || appr.status === "cancelled"))
    throw conflict("This refund was turned down in Approvals, so it can't be approved here. Reject it, or raise a new refund.");
  const asker = appr?.requested_by ?? rf.initiated_by;
  if (input.decision === "approve" && over && asker === input.actor.user.id)
    throw new ORPCError("FORBIDDEN", { message: "You asked for this refund, so someone else has to approve it." });
}

/**
 * Marks a refund's open approval request as decided in the queue, so the inbox and the queue never disagree. The
 * asker may withdraw (reject) their own request; only someone else may approve it (checkQueueDecision).
 */
export async function closeRefundApproval(tx: Tx, refundId: string, decision: "approve" | "reject", actor: AdminActor, note: string | null) {
  const appr = await refundApproval(tx, refundId);
  if (!appr || appr.status !== "pending") return;
  if (decision === "reject" && appr.requested_by === actor.user.id) {
    // The asker turning down their own refund withdraws the request: nobody else decided it, so it is "cancelled"
    // with no decider (the two-people check on approval_requests forbids recording the asker as the decider).
    await tx.execute(sql`
      update approval_requests set status = 'cancelled', decided_at = now(), decision_note = ${note}
      where id = ${appr.id}`);
    return;
  }
  await tx.execute(sql`
    update approval_requests set status = ${decision === "approve" ? "executed" : "rejected"}, decided_by = ${actor.user.id}, decided_at = now(),
      decision_note = ${note}, executed_at = ${decision === "approve" ? sql`now()` : sql`null`}
    where id = ${appr.id}`);
}

/**
 * Puts a staff-made refund (or one queued by an admin cancellation in this transaction) above the limit on hold for a
 * second person. Returns the approval request id.
 */
export async function askSecondApprover(
  tx: Tx,
  actor: AdminActor,
  refund: { id: string; amountPaise: number; subOrderNo: string; reason: string },
): Promise<string> {
  const { id } = await requestApproval(tx, {
    kind: REFUND_APPROVAL_KIND,
    payload: { refundId: refund.id },
    amountPaise: refund.amountPaise,
    reason: refund.reason,
    requestedBy: actor,
    entityType: "refund",
    entityId: refund.id,
    summary: `Refund ${rupees(refund.amountPaise)} on ${refund.subOrderNo}`,
  });
  return id;
}

/**
 * What staff have already refunded (or asked to refund) on one shop order: every staff-made refund that isn't rejected
 * or failed. The limit applies to this total plus the new refund, so splitting a big refund into small ones doesn't
 * get round the second approver.
 */
export async function staffRefundedPaise(tx: Tx, sellerOrderId: string): Promise<number> {
  const r = await tx.execute<{ sum: string }>(sql`
    select coalesce(sum(amount_paise), 0) as sum from refunds
    where seller_order_id = ${sellerOrderId} and initiated_by is not null and status not in ('rejected', 'failed')`);
  return Number(r.rows[0]?.sum ?? 0);
}

/**
 * After staff move a shop's part in this transaction (cancel, reject, return received, back at the shop, a
 * customer's cancellation approved, an own-store action): a refund the state machine queued straight away
 * (`pending`, not yet sent) that takes the staff-made refunds on this order above the limit is held for a second
 * person instead (phase2plan.md 3: "Refund above limit — approve"). Returns how many were held.
 */
export async function holdNewRefundsOverLimit(tx: Tx, actor: AdminActor, sellerOrderId: string, reason: string): Promise<number> {
  const { refundSelfLimitPaise } = await getApprovalLimits(tx);
  const held = await tx.execute<{ id: string; amount_paise: string; sub_order_no: string }>(sql`
    update refunds rf set status = 'awaiting_approval', initiated_by = ${actor.user.id}, updated_at = now()
    from seller_orders so
    where so.id = rf.seller_order_id and rf.seller_order_id = ${sellerOrderId} and rf.status = 'pending'
      and rf.provider_refund_id is null and rf.created_at = now()
      and rf.amount_paise + (
        select coalesce(sum(o.amount_paise), 0) from refunds o
        where o.seller_order_id = rf.seller_order_id and o.id <> rf.id and o.initiated_by is not null and o.status not in ('rejected', 'failed')
      ) > ${refundSelfLimitPaise}
    returning rf.id, rf.amount_paise, so.sub_order_no`);
  for (const h of held.rows)
    await askSecondApprover(tx, actor, { id: h.id, amountPaise: Number(h.amount_paise), subOrderNo: h.sub_order_no, reason });
  return held.rows.length;
}

registerApprovalKind<{ refundId: string }>(REFUND_APPROVAL_KIND, {
  label: "Refund above the limit",
  permission: "refunds.approve",
  schema: z.object({ refundId: z.uuid() }),
  execute: async (tx, p, { approver, request }) => {
    // The approver's note doubles as the UPI transfer reference for cash-on-delivery refunds.
    const n = await tx.execute<{ decision_note: string | null }>(sql`select decision_note from approval_requests where id = ${request.id}`);
    const { to } = await applyRefundDecision(tx, {
      id: p.refundId,
      decision: "approve",
      note: n.rows[0]?.decision_note ?? null,
      actor: approver,
    });
    return { refundId: p.refundId, status: to };
  },
  // Rejected in the Approvals inbox: the held refund is closed too (the rejection note is the reason the customer
  // sees), so it doesn't sit in the refund queue as "awaiting approval". Already decided elsewhere → nothing to do.
  onReject: async (tx, p, { actor, note }) => {
    const r = await tx.execute<{ status: string }>(sql`select status from refunds where id = ${p.refundId} for update`);
    if (r.rows[0]?.status !== "awaiting_approval") return;
    await applyRefundDecision(tx, { id: p.refundId, decision: "reject", note, actor });
  },
});

import { sql } from "drizzle-orm";
import {
  IllegalTransitionError,
  returnEligibility,
  returnReasonLabel,
  type OrderStatus,
} from "@toumun/domain";
import {
  RETURN_STATUS_LABEL,
  RETURN_STATUSES,
  type AdminReturnRow,
  type ReturnInfo,
  type ReturnOffer,
  type ReturnStatus,
  type SellerReturnRow,
} from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { reversalLines } from "../../lib/refund-reversal";
import { postJournal } from "../../lib/journal";
import {
  notifyRefundAwaiting,
  notifyReturnRejected,
  notifyReturnRequested,
} from "../../lib/order-alerts";
import {
  badRequest,
  conflict,
  notFound,
  os,
  requireStaff,
  requireUser,
  sellerCan,
} from "../../orpc";
import { transitionSellerOrder } from "./service";
import { audit, tellSeller } from "../admin/audit";

/**
 * Returns, end to end (phase1plan.md 9.3, 8.2 "Returns", 9.11 second-hand rule).
 *
 *   customer asks (reason, photos, inside the window)      delivered        → return_requested
 *   shop approves / rejects (reason the customer sees)     return_requested → return_approved | return_rejected
 *   rider collects from the customer (rider router)        return_approved  → return_picked
 *   shop confirms the parcel arrived                       return_picked    → return_received  (refund queued, awaiting an admin)
 *   refund sent (worker, or admin for cash orders)         return_received  → refunded
 *
 * A return covers the whole shop order, so the refund reverses that order's ledger entry line for line.
 */

type ReturnDb = {
  id: string;
  seller_order_id: string;
  status: ReturnStatus;
  reason_code: string;
  note: string | null;
  photo_media_ids: string[];
  decision_note: string | null;
  created_at: Date;
};

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

export const toReturnInfo = (r: ReturnDb): ReturnInfo => ({
  id: r.id,
  status: r.status,
  statusLabel: RETURN_STATUS_LABEL[r.status],
  reasonCode: r.reason_code,
  reasonLabel: returnReasonLabel(r.reason_code),
  note: r.note,
  photoIds: r.photo_media_ids ?? [],
  decisionNote: r.decision_note,
  createdAt: new Date(r.created_at).toISOString(),
});

/** The customer's view of returns for the parts of one order: the offer (window, reasons, rule) and any return asked for. */
export async function returnViews(
  db: Db,
  parts: { id: string; status: OrderStatus }[],
  paymentMethod: "online" | "cod",
  now = new Date(),
): Promise<Map<string, { offer: ReturnOffer | null; info: ReturnInfo | null }>> {
  const out = new Map<string, { offer: ReturnOffer | null; info: ReturnInfo | null }>();
  if (!parts.length) return out;
  const ids = `{${parts.map((p) => p.id).join(",")}}`;
  const [meta, rets] = await Promise.all([
    db.execute<{
      id: string;
      delivered_at: Date | null;
      return_by: Date | null;
      second_hand: boolean;
    }>(sql`
      select so.id, so.delivered_at, so.return_by,
        exists (select 1 from order_items oi join products p on p.id = oi.product_id where oi.seller_order_id = so.id and p.condition is not null) as second_hand
      from seller_orders so where so.id = any(${ids}::uuid[])`),
    db.execute<ReturnDb>(sql`select * from returns where seller_order_id = any(${ids}::uuid[])`),
  ]);
  for (const p of parts) {
    const m = meta.rows.find((x) => x.id === p.id);
    const ret = rets.rows.find((x) => x.seller_order_id === p.id);
    let offer: ReturnOffer | null = null;
    if (m && p.status === "delivered" && !ret) {
      const e = returnEligibility({
        deliveredAt: m.delivered_at ? new Date(m.delivered_at) : null,
        returnBy: m.return_by ? new Date(m.return_by) : null,
        secondHand: m.second_hand,
        now,
      });
      offer = {
        open: e.open,
        deadline: e.deadline?.toISOString() ?? null,
        reasons: e.reasons,
        photosRequired: e.photosRequired,
        needsRefundUpi: paymentMethod === "cod",
        rule: e.rule,
      };
    }
    out.set(p.id, { offer, info: ret ? toReturnInfo(ret) : null });
  }
  return out;
}

// Customer ------------------------------------------------------------------------------------------

export const requestReturn = os.orders.requestReturn
  .use(requireUser)
  .handler(async ({ input, context }) => {
    const { db, user } = context;
    const created = await db.transaction(async (tx) => {
      const r = await tx.execute<{
        status: OrderStatus;
        delivered_at: Date | null;
        return_by: Date | null;
        payment_method: "online" | "cod";
        second_hand: boolean;
      }>(sql`
      select so.status, so.delivered_at, so.return_by, o.payment_method,
        exists (select 1 from order_items oi join products p on p.id = oi.product_id where oi.seller_order_id = so.id and p.condition is not null) as second_hand
      from seller_orders so join orders o on o.id = so.order_id
      where so.id = ${input.sellerOrderId} and o.user_id = ${user.id} for update of so`);
      const so = r.rows[0];
      if (!so) throw notFound("Order");
      const existing = await tx.execute(
        sql`select 1 from returns where seller_order_id = ${input.sellerOrderId}`,
      );
      if (existing.rows[0])
        throw conflict(
          "You've already asked to return this order. You can follow it on this page.",
        );
      if (so.status !== "delivered") throw conflict("Only a delivered order can be returned.");

      const e = returnEligibility({
        deliveredAt: so.delivered_at ? new Date(so.delivered_at) : null,
        returnBy: so.return_by ? new Date(so.return_by) : null,
        secondHand: so.second_hand,
        now: new Date(),
      });
      if (!e.deadline)
        throw conflict(
          "Items in this order can't be returned. The return rule was shown on the product page.",
        );
      if (!e.open) throw conflict("The return window for this order has closed.");
      if (!e.reasons.includes(input.reasonCode))
        throw badRequest("Second-hand items can be returned only if they are not as described.");
      const photos = [...new Set(input.photoMediaIds)];
      if (e.photosRequired && photos.length === 0)
        throw badRequest("Add at least one photo that shows the problem.");
      if (so.payment_method === "cod" && !input.refundUpi)
        throw badRequest("Enter the UPI ID where we should send your refund.");
      if (photos.length) {
        const ok = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from media where id = any(${`{${photos.join(",")}}`}::uuid[])
          and owner_type = 'return' and owner_id = ${input.sellerOrderId} and uploaded_by = ${user.id}`);
        if ((ok.rows[0]?.n ?? 0) !== photos.length)
          throw badRequest("One of the photos didn't upload. Please add it again.");
      }

      const ins = await tx.execute<ReturnDb>(sql`
      insert into returns (seller_order_id, user_id, reason_code, note, photo_media_ids, refund_upi)
      values (${input.sellerOrderId}, ${user.id}, ${input.reasonCode}, ${input.note || null}, ${JSON.stringify(photos)}::jsonb,
        ${so.payment_method === "cod" ? (input.refundUpi ?? null) : null})
      returning *`);
      const ret = ins.rows[0]!;
      await tx.execute(sql`
      insert into return_items (return_id, order_item_id, qty)
      select ${ret.id}, oi.id, oi.qty from order_items oi where oi.seller_order_id = ${input.sellerOrderId}`);
      await transitionSellerOrder(tx, {
        sellerOrderId: input.sellerOrderId,
        to: "return_requested",
        actor: "customer",
        actorId: user.id,
        note: returnReasonLabel(input.reasonCode),
      });
      return ret;
    });
    await notifyReturnRequested(db, input.sellerOrderId, returnReasonLabel(created.reason_code));
    return toReturnInfo(created);
  });

// Shop ------------------------------------------------------------------------------------------------

type SellerReturnDb = ReturnDb & {
  sub_order_no: string;
  order_status: OrderStatus;
  customer_name: string | null;
  locality: string | null;
  total_paise: string;
  payment_method: "online" | "cod";
  delivered_at: Date | null;
  picked_at: Date | null;
  received_at: Date | null;
  items: { title: string; variantLabel: string | null; qty: number; imageKey: string | null }[];
};

const SELLER_SELECT = sql`
  select rt.*, so.sub_order_no, so.status as order_status, o.address->>'name' as customer_name, o.address->>'locality' as locality,
    so.total_paise, o.payment_method, so.delivered_at,
    coalesce((select json_agg(json_build_object('title', oi.title_snapshot, 'variantLabel', oi.variant_label, 'qty', ri.qty, 'imageKey', oi.image_key) order by oi.id)
      from return_items ri join order_items oi on oi.id = ri.order_item_id where ri.return_id = rt.id), '[]') as items
  from returns rt join seller_orders so on so.id = rt.seller_order_id join orders o on o.id = so.order_id`;

const toSellerRow = (r: SellerReturnDb): SellerReturnRow => ({
  ...toReturnInfo(r),
  sellerOrderId: r.seller_order_id,
  subOrderNo: r.sub_order_no,
  orderStatus: r.order_status,
  customerName: (r.customer_name ?? "").split(" ")[0] ?? "",
  locality: r.locality ?? "",
  totalPaise: Number(r.total_paise),
  paymentMethod: r.payment_method,
  items: r.items,
  requestedAt: new Date(r.created_at).toISOString(),
  deliveredAt: iso(r.delivered_at),
  pickedAt: iso(r.picked_at),
  receivedAt: iso(r.received_at),
  canDecide: r.status === "requested" && r.order_status === "return_requested",
  canMarkReceived: r.status === "picked" && r.order_status === "return_picked",
});

async function loadSellerReturn(
  db: Db | Tx,
  storeId: string,
  id: string,
): Promise<SellerReturnRow> {
  const r = await db.execute<SellerReturnDb>(
    sql`${SELLER_SELECT} where rt.id = ${id} and so.store_id = ${storeId}`,
  );
  if (!r.rows[0]) throw notFound("Return");
  return toSellerRow(r.rows[0]);
}

const sellerReturns = os.seller.returns
  .use(sellerCan("orders"))
  .handler(async ({ input, context }) => {
    const open = input.tab === "open";
    const r = await context.db.execute<SellerReturnDb>(sql`
    ${SELLER_SELECT} where so.store_id = ${context.storeId}
      and ${open ? sql`rt.status in ('requested', 'approved', 'picked')` : sql`rt.status in ('rejected', 'received', 'refunded')`}
    order by ${open ? sql`(rt.status = 'requested') desc, rt.created_at` : sql`rt.updated_at desc`} limit 200`);
    return r.rows.map(toSellerRow);
  });

const returnDecision = os.seller.returnDecision
  .use(sellerCan("orders"))
  .handler(async ({ input, context }) => {
    const { db, user, storeId } = context;
    const note = input.note?.trim() || null;
    if (input.decision === "reject" && !note)
      throw badRequest("Write the reason. The customer sees it.");
    const soId = await db.transaction(async (tx) => {
      const r = await tx.execute<{ status: ReturnStatus; seller_order_id: string }>(sql`
      select rt.status, rt.seller_order_id from returns rt join seller_orders so on so.id = rt.seller_order_id
      where rt.id = ${input.id} and so.store_id = ${storeId} for update of rt`);
      const ret = r.rows[0];
      if (!ret) throw notFound("Return");
      if (ret.status !== "requested")
        throw conflict("This return has already been decided. Refresh the page.");
      const to = input.decision === "approve" ? "return_approved" : "return_rejected";
      try {
        await transitionSellerOrder(tx, {
          sellerOrderId: ret.seller_order_id,
          to,
          actor: "seller",
          actorId: user.id,
          note,
        });
      } catch (e) {
        if (e instanceof IllegalTransitionError)
          throw conflict("This order has moved on. Refresh the page.");
        throw e;
      }
      await tx.execute(sql`
      update returns set status = ${input.decision === "approve" ? "approved" : "rejected"}, decision_note = ${note},
        decided_by = ${user.id}, decided_at = now(), updated_at = now()
      where id = ${input.id}`);
      // A reverse job for the riders: collect from the customer, bring to the shop.
      if (input.decision === "approve")
        await tx.execute(
          sql`insert into shipments (seller_order_id, kind, carrier) values (${ret.seller_order_id}, 'return', 'platform_rider')`,
        );
      return ret.seller_order_id;
    });
    if (input.decision === "reject") await notifyReturnRejected(db, soId, note!);
    return loadSellerReturn(db, storeId, input.id);
  });

const returnReceived = os.seller.returnReceived
  .use(sellerCan("orders"))
  .handler(async ({ input, context }) => {
    const { db, user, storeId } = context;
    const soId = await db.transaction(async (tx) => {
      const r = await tx.execute<{
        status: ReturnStatus;
        seller_order_id: string;
        reason_code: string;
      }>(sql`
      select rt.status, rt.seller_order_id, rt.reason_code from returns rt join seller_orders so on so.id = rt.seller_order_id
      where rt.id = ${input.id} and so.store_id = ${storeId} for update of rt`);
      const ret = r.rows[0];
      if (!ret) throw notFound("Return");
      if (ret.status !== "picked")
        throw conflict("Mark it received once the rider has brought it to the shop.");
      // Online payments: the state machine queues the refund (awaiting an admin). Cash orders: below.
      await transitionSellerOrder(tx, {
        sellerOrderId: ret.seller_order_id,
        to: "return_received",
        actor: "seller",
        actorId: user.id,
        note: `Return: ${returnReasonLabel(ret.reason_code)}`,
      });
      await tx.execute(
        sql`update returns set status = 'received', received_at = now(), updated_at = now() where id = ${input.id}`,
      );
      await queueCodReturnRefund(
        tx,
        ret.seller_order_id,
        `Return: ${returnReasonLabel(ret.reason_code)}`,
      );
      return ret.seller_order_id;
    });
    await notifyRefundAwaiting(db, soId);
    return loadSellerReturn(db, storeId, input.id);
  });

/**
 * Cash-on-delivery returns: the money was collected in cash, so the refund goes to the UPI ID the customer gave.
 * It waits for an admin like every return refund; the admin sends it and records the reference (admin/refunds.ts).
 */
async function queueCodReturnRefund(tx: Tx, sellerOrderId: string, reason: string) {
  await tx.execute(sql`
    insert into refunds (payment_id, seller_order_id, amount_paise, method, reason, status)
    select null, cc.seller_order_id, cc.amount_paise, 'upi', ${reason}, 'awaiting_approval'
    from cod_collections cc
    where cc.seller_order_id = ${sellerOrderId}
      and not exists (select 1 from refunds where seller_order_id = ${sellerOrderId} and status not in ('rejected', 'failed'))`);
}

export const sellerReturnsRouter = { returns: sellerReturns, returnDecision, returnReceived };

// Money ------------------------------------------------------------------------------------------------

/**
 * Reverses a seller order's money entry (`capture:` or `cod_collect:`) line for line for a refund that went out,
 * so every account goes back to where it was before the sale. Idempotent on the refund id.
 */
export async function reverseOrderEntry(
  tx: Tx,
  opts: { refundId: string; sourceKey: string; reason: string; /** Partial refunds reverse in proportion; absent = the whole entry. */ amountPaise?: number },
) {
  const lines = await tx.execute<{
    code: string;
    seller_id: string | null;
    debit_paise: string;
    credit_paise: string;
  }>(sql`
    select a.code, a.seller_id, l.debit_paise, l.credit_paise from journal_entries e
    join ledger_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id
    where e.idempotency_key = ${opts.sourceKey}`);
  if (!lines.rows.length) return;
  await postJournal(tx, {
    kind: "refund",
    refType: "refund",
    refId: opts.refundId,
    idempotencyKey: `refund:${opts.refundId}`,
    memo: `Refund: ${opts.reason}`,
    lines: reversalLines(lines.rows, opts.amountPaise ?? Number.MAX_SAFE_INTEGER),
  });
}

/** Once a refund for a received return (or a parcel back from a failed delivery) has gone out, close the order and the return. */
export async function closeAfterRefund(tx: Tx, sellerOrderId: string) {
  const r = await tx.execute<{ status: OrderStatus }>(
    sql`select status from seller_orders where id = ${sellerOrderId}`,
  );
  if (r.rows[0]?.status !== "return_received") return;
  await transitionSellerOrder(tx, {
    sellerOrderId,
    to: "refunded",
    actor: "system",
    actorId: null,
    note: "Refund sent",
  });
  await tx.execute(
    sql`update returns set status = 'refunded', updated_at = now() where seller_order_id = ${sellerOrderId}`,
  );
}

// Admin ------------------------------------------------------------------------------------------------

type AdminReturnDb = SellerReturnDb & {
  order_id: string;
  order_no: string;
  store_name: string;
  refund_upi: string | null;
  decided_by_name: string | null;
  refund_id: string | null;
  refund_status: string | null;
  refund_amount: string | null;
};

const adminReturns = os.admin.returns.use(requireStaff("orders.view")).handler(async ({ input, context }) => {
  const { db } = context;
  const r = await db.execute<AdminReturnDb>(sql`
    select rt.*, so.sub_order_no, so.status as order_status, o.address->>'name' as customer_name, o.address->>'locality' as locality,
      so.total_paise, o.payment_method, so.delivered_at, o.id as order_id, o.order_no, st.name as store_name, du.name as decided_by_name,
      rf.id as refund_id, rf.status as refund_status, rf.amount_paise as refund_amount,
      coalesce((select json_agg(json_build_object('title', oi.title_snapshot, 'variantLabel', oi.variant_label, 'qty', ri.qty, 'imageKey', oi.image_key) order by oi.id)
        from return_items ri join order_items oi on oi.id = ri.order_item_id where ri.return_id = rt.id), '[]') as items
    from returns rt join seller_orders so on so.id = rt.seller_order_id join orders o on o.id = so.order_id join stores st on st.id = so.store_id
    left join users du on du.id = rt.decided_by
    left join lateral (select id, status, amount_paise from refunds where seller_order_id = so.id order by created_at desc limit 1) rf on true
    where (${input.status ?? null}::text is null or rt.status = ${input.status ?? null})
    order by rt.created_at desc limit 300`);
  const c = await db.execute<{ status: ReturnStatus; n: number }>(
    sql`select status, count(*)::int as n from returns group by status`,
  );
  const counts = Object.fromEntries(
    RETURN_STATUSES.map((s) => [s, c.rows.find((x) => x.status === s)?.n ?? 0]),
  ) as Record<ReturnStatus, number>;
  const items: AdminReturnRow[] = r.rows.map((x) => {
    const { canDecide: _d, canMarkReceived: _m, ...row } = toSellerRow(x);
    return {
      ...row,
      customerName: x.customer_name ?? "",
      orderId: x.order_id,
      orderNo: x.order_no,
      storeName: x.store_name,
      refundUpi: x.refund_upi,
      decidedBy: x.decided_by_name,
      refund: x.refund_id
        ? { id: x.refund_id, status: x.refund_status!, amountPaise: Number(x.refund_amount) }
        : null,
    };
  });
  return { items, counts };
});

/**
 * The shop rejected a return; an admin overrules it (phase1plan.md 9.3: the seller cannot refuse a refund on their
 * own). Same steps as a shop approval: the return is approved, a rider job is created to collect it, and the
 * refund later waits for the usual admin approval. Audited; the customer (status update) and the shop are told.
 */
const returnOverride = os.admin.returnOverride.use(requireStaff("orders.manage")).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const r = await tx.execute<{ status: ReturnStatus; seller_order_id: string; seller_id: string; sub_order_no: string; decision_note: string | null }>(sql`
      select rt.status, rt.seller_order_id, so.seller_id, so.sub_order_no, rt.decision_note
      from returns rt join seller_orders so on so.id = rt.seller_order_id where rt.id = ${input.id} for update of rt`);
    const ret = r.rows[0];
    if (!ret) throw notFound("Return");
    if (ret.status !== "rejected") throw conflict("Only a return the shop rejected can be overruled. Refresh the page.");
    try {
      await transitionSellerOrder(tx, {
        sellerOrderId: ret.seller_order_id,
        to: "return_approved",
        actor: "admin",
        actorId: context.user.id,
        note: input.note,
      });
    } catch (e) {
      if (e instanceof IllegalTransitionError) throw conflict("This order has moved on. Refresh the page.");
      throw e;
    }
    await tx.execute(sql`
      update returns set status = 'approved', decision_note = ${input.note}, decided_by = ${context.user.id}, decided_at = now(), updated_at = now()
      where id = ${input.id}`);
    await tx.execute(sql`
      insert into shipments (seller_order_id, kind, carrier)
      select ${ret.seller_order_id}, 'return', 'platform_rider'
      where not exists (select 1 from shipments where seller_order_id = ${ret.seller_order_id} and kind = 'return')`);
    await audit(tx, context, {
      action: "return.override_approve",
      entityType: "return",
      entityId: input.id,
      before: { status: "rejected", shopReason: ret.decision_note },
      after: { status: "approved" },
      reason: input.note,
    });
    await tellSeller(
      tx,
      ret.seller_id,
      `Return approved by NEIKart: ${ret.sub_order_no}`,
      `NEIKart support overruled the rejection of the return for ${ret.sub_order_no}. A rider will bring it back to you. ${input.note}`,
      "/orders?tab=returns",
    );
    return { status: "approved" as const };
  });
});

export const adminReturnsRouter = { returns: adminReturns, returnOverride };

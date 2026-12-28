/**
 * Read side of the Money section (phase2plan.md 4.8): overview figures, collections, refunds, commission earned,
 * the ledger, COD cash and tax reports. Every figure is read from the ledger or the records it was booked from,
 * so the pages, the downloads and the seller's own screens agree.
 */
import { sql, type SQL } from "drizzle-orm";
import type {
  AdjustmentRow,
  CommissionRow,
  JournalEntryRow,
  MoneyCollectionRow,
  MoneyHoldRow,
  MoneyRefundRow,
  MoneyTax,
  PayoutRow,
  PayoutRunRow,
  PendingAdjustment,
  ReconciliationRow,
} from "@toumun/contracts";
import type { Db } from "../../db";
import { depositRef, indiaDate } from "./money-service";

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const n = (v: string | number | null | undefined) => Number(v ?? 0);
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** A date range in India days (inclusive), defaulting to the last `days` days. */
export function indiaRange(from?: string, to?: string, days = 30): { from: string; to: string } {
  const today = indiaDate(new Date());
  const t = to ?? today;
  const f = from ?? new Date(Date.parse(`${t}T00:00:00Z`) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  return f <= t ? { from: f, to: t } : { from: t, to: f };
}
const inRange = (col: SQL, r: { from: string; to: string }) =>
  sql`(${col} at time zone 'Asia/Kolkata')::date between ${r.from}::date and ${r.to}::date`;

/** "2026-12" → first and last India day of the month. */
export function monthRange(month?: string) {
  const m = month ?? indiaDate(new Date()).slice(0, 7);
  const [y, mm] = m.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, mm, 0)).getUTCDate();
  return { month: m, from: `${m}-01`, to: `${m}-${String(last).padStart(2, "0")}` };
}

/** Journal entries tied to a seller order: its sale entry and the refund reversals. */
/**
 * Ledger accounts that together make a seller order's sale value (what the shop sold for, before NEIKart's deductions):
 * the shop's payable plus commission, GST on it, the payment fee and its GST (docs/adr/017-payment-fee.md), TCS and TDS.
 */
const SELLER_GROSS_CODES = sql.raw(
  `('commission_revenue', 'gst_output', 'payment_fee_revenue', 'payment_fee_gst', 'tcs_payable', 'tds_payable')`,
);
const ENTRY_SO = sql`
  select e.id, e.kind, e.created_at as occurred_at, e.ref_id as so_id from journal_entries e
  where e.ref_type = 'seller_order' and e.kind in ('capture', 'cod_collect')
  union all
  select e.id, e.kind, e.created_at as occurred_at, rf.seller_order_id from journal_entries e join refunds rf on rf.id = e.ref_id where e.ref_type = 'refund'`;

const STORE_NAME = sql`left join lateral (select name from stores where seller_id = se.id and deleted_at is null order by created_at limit 1) st on true`;

// Collections -----------------------------------------------------------------------------------------------------------

export async function listCollections(
  db: Db,
  input: { kind?: "online" | "cod"; q?: string; from?: string; to?: string; page: number; pageSize: number },
) {
  const range = indiaRange(input.from, input.to);
  const q = input.q?.trim();
  const base = sql`
    select * from (
      select p.id, 'online' as kind, p.order_id, o.order_no, coalesce(u.name, o.address->>'name', '') as customer_name, p.amount_paise,
        p.method, p.provider, p.provider_payment_id as provider_ref, null::text as rider_name, true as deposited,
        p.status, p.captured_at as at
      from payments p join orders o on o.id = p.order_id left join users u on u.id = o.user_id
      where p.captured_at is not null
      union all
      select c.id, 'cod', so.order_id, so.sub_order_no, coalesce(u.name, o.address->>'name', ''), c.amount_paise,
        'cash', null, c.deposit_ref, r.name, c.deposited_at is not null,
        case when c.deposited_at is null then 'with_rider' else 'handed_in' end, c.collected_at
      from cod_collections c join seller_orders so on so.id = c.seller_order_id join orders o on o.id = so.order_id
      left join users u on u.id = o.user_id left join users r on r.id = c.rider_user_id
    ) x
    where ${inRange(sql`x.at`, range)}
      ${input.kind ? sql`and x.kind = ${input.kind}` : sql``}
      ${q ? sql`and (x.order_no ilike ${like(q)} or x.customer_name ilike ${like(q)} or coalesce(x.provider_ref, '') ilike ${like(q)})` : sql``}`;
  const [rows, totals] = await Promise.all([
    db.execute<{
      id: string;
      kind: "online" | "cod";
      order_id: string;
      order_no: string;
      customer_name: string;
      amount_paise: string;
      method: string | null;
      provider: string | null;
      provider_ref: string | null;
      rider_name: string | null;
      deposited: boolean;
      status: string;
      at: Date;
    }>(sql`${base} order by x.at desc limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    db.execute<{ online: string; cod: string; count: number }>(sql`
      select coalesce(sum(amount_paise) filter (where kind = 'online'), 0) as online, coalesce(sum(amount_paise) filter (where kind = 'cod'), 0) as cod,
        count(*)::int as count from (${base}) t`),
  ]);
  const t = totals.rows[0]!;
  const items: MoneyCollectionRow[] = rows.rows.map((x) => ({
    id: x.id,
    kind: x.kind,
    orderId: x.order_id,
    orderNo: x.order_no,
    customerName: x.customer_name,
    amountPaise: n(x.amount_paise),
    method: x.kind === "cod" ? null : x.method,
    provider: x.provider,
    providerRef: x.kind === "cod" && x.provider_ref ? depositRef(x.provider_ref) : x.provider_ref,
    riderName: x.rider_name,
    deposited: x.deposited,
    status: x.status,
    at: iso(x.at)!,
  }));
  return { items, totals: { onlinePaise: n(t.online), codPaise: n(t.cod), count: t.count }, total: t.count, page: input.page, pageSize: input.pageSize, range };
}

// Refunds ---------------------------------------------------------------------------------------------------------------

export async function listRefunds(
  db: Db,
  input: { status?: MoneyRefundRow["status"]; q?: string; from?: string; to?: string; page: number; pageSize: number },
) {
  const range = indiaRange(input.from, input.to, 90);
  const q = input.q?.trim();
  const from = sql`
    from refunds rf join seller_orders so on so.id = rf.seller_order_id join stores st on st.id = so.store_id join orders o on o.id = so.order_id
    left join users u on u.id = o.user_id
    where ${inRange(sql`rf.created_at`, range)}
    ${q ? sql`and (so.sub_order_no ilike ${like(q)} or st.name ilike ${like(q)} or coalesce(u.name, '') ilike ${like(q)})` : sql``}`;
  const [rows, totals] = await Promise.all([
    db.execute<{
      id: string;
      order_id: string;
      sub_order_no: string;
      shop_name: string;
      customer_name: string | null;
      amount_paise: string;
      status: MoneyRefundRow["status"];
      method: MoneyRefundRow["method"];
      reason: string;
      provider_refund_id: string | null;
      created_at: Date;
      updated_at: Date;
    }>(sql`
      select rf.id, so.order_id, so.sub_order_no, st.name as shop_name, coalesce(u.name, o.address->>'name') as customer_name, rf.amount_paise, rf.status, rf.method,
        rf.reason, rf.provider_refund_id, rf.created_at, rf.updated_at
      ${from} ${input.status ? sql`and rf.status = ${input.status}` : sql``}
      order by rf.created_at desc limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    db.execute<{ processed: string; pending: string; awaiting: string; failed: string; count: number; filtered: number }>(sql`
      select coalesce(sum(rf.amount_paise) filter (where rf.status = 'processed'), 0) as processed,
        coalesce(sum(rf.amount_paise) filter (where rf.status = 'pending'), 0) as pending,
        coalesce(sum(rf.amount_paise) filter (where rf.status = 'awaiting_approval'), 0) as awaiting,
        coalesce(sum(rf.amount_paise) filter (where rf.status = 'failed'), 0) as failed,
        count(*)::int as count,
        count(*) filter (where ${input.status ? sql`rf.status = ${input.status}` : sql`true`})::int as filtered
      ${from}`),
  ]);
  const t = totals.rows[0]!;
  return {
    items: rows.rows.map(
      (x): MoneyRefundRow => ({
        id: x.id,
        orderId: x.order_id,
        subOrderNo: x.sub_order_no,
        shopName: x.shop_name,
        customerName: x.customer_name ?? "",
        amountPaise: n(x.amount_paise),
        status: x.status,
        method: x.method,
        reason: x.reason,
        providerRefundId: x.provider_refund_id,
        createdAt: iso(x.created_at)!,
        updatedAt: iso(x.updated_at)!,
      }),
    ),
    totals: { processedPaise: n(t.processed), pendingPaise: n(t.pending), awaitingPaise: n(t.awaiting), failedPaise: n(t.failed), count: t.count },
    total: t.filtered,
    page: input.page,
    pageSize: input.pageSize,
    range,
  };
}

// Runs and payouts --------------------------------------------------------------------------------------------------------

type RunDb = {
  id: string;
  run_no: string;
  status: PayoutRunRow["status"];
  cutoff_at: Date;
  payout_count: number;
  total_paise: string;
  provider: PayoutRunRow["provider"];
  paid: number;
  failed: number;
  created_by: string | null;
  approved_by: string | null;
  created_at: Date;
  started_at: Date | null;
  completed_at: Date | null;
  note: string | null;
};
const RUN_SELECT = sql`
  select r.id, r.run_no, r.status, r.cutoff_at, r.payout_count, r.total_paise, r.provider, r.created_at, r.started_at, r.completed_at, r.note,
    cu.name as created_by, au.name as approved_by,
    (select count(*)::int from payouts p where p.run_id = r.id and p.status = 'paid') as paid,
    (select count(*)::int from payouts p where p.run_id = r.id and p.status = 'failed') as failed
  from payout_runs r left join users cu on cu.id = r.created_by left join users au on au.id = r.approved_by`;
const toRunRow = (r: RunDb): PayoutRunRow => ({
  id: r.id,
  runNo: r.run_no,
  status: r.status,
  cutoffAt: iso(r.cutoff_at)!,
  payoutCount: r.payout_count,
  totalPaise: n(r.total_paise),
  provider: r.provider,
  paidCount: r.paid,
  failedCount: r.failed,
  createdBy: r.created_by,
  approvedBy: r.approved_by,
  createdAt: iso(r.created_at)!,
  startedAt: iso(r.started_at),
  completedAt: iso(r.completed_at),
  note: r.note,
});

export async function listRuns(db: Db, input: { status?: PayoutRunRow["status"]; page: number; pageSize: number }) {
  const where = input.status ? sql`where r.status = ${input.status}` : sql``;
  const [rows, count] = await Promise.all([
    db.execute<RunDb>(sql`${RUN_SELECT} ${where} order by r.created_at desc limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    db.execute<{ n: number }>(sql`select count(*)::int as n from payout_runs r ${where}`),
  ]);
  return { items: rows.rows.map(toRunRow), total: count.rows[0]!.n, page: input.page, pageSize: input.pageSize };
}

export async function getRun(db: Db, id: string) {
  const r = await db.execute<RunDb>(sql`${RUN_SELECT} where r.id = ${id}`);
  return r.rows[0] ? toRunRow(r.rows[0]) : null;
}

type PayoutDb = {
  id: string;
  run_id: string | null;
  run_no: string | null;
  provider: PayoutRunRow["provider"] | null;
  seller_id: string;
  shop_name: string;
  order_count: number;
  gross_paise: string;
  commission_paise: string;
  taxes: string;
  payment_fee_paise: string;
  adjustments_paise: string;
  net_paise: string;
  status: PayoutRow["status"];
  utr: string | null;
  paid_at: Date | null;
  provider_ref: string | null;
  failure_reason: string | null;
  created_at: Date;
};
const PAYOUT_FROM = sql`
  from payouts p left join payout_runs r on r.id = p.run_id join sellers se on se.id = p.seller_id ${STORE_NAME}`;
const PAYOUT_SELECT = sql`
  select p.id, p.run_id, r.run_no, r.provider, p.seller_id, coalesce(st.name, se.display_name) as shop_name,
    (select count(*)::int from payout_items pi where pi.payout_id = p.id) as order_count,
    p.gross_paise, p.commission_paise, (p.gst_on_commission_paise + p.tcs_paise + p.tds_paise) as taxes, p.payment_fee_paise, p.adjustments_paise, p.net_paise,
    p.status, p.utr, p.paid_at, p.provider_ref, p.failure_reason, p.created_at
  ${PAYOUT_FROM}`;
const toPayoutRow = (p: PayoutDb): PayoutRow => ({
  id: p.id,
  runId: p.run_id,
  runNo: p.run_no,
  sellerId: p.seller_id,
  shopName: p.shop_name,
  orderCount: p.order_count,
  grossPaise: n(p.gross_paise),
  commissionPaise: n(p.commission_paise),
  taxesPaise: n(p.taxes),
  paymentFeePaise: n(p.payment_fee_paise),
  adjustmentsPaise: n(p.adjustments_paise),
  netPaise: n(p.net_paise),
  status: p.status,
  utr: p.utr,
  paidAt: iso(p.paid_at),
  providerRef: p.provider_ref,
  failureReason: p.failure_reason,
  createdAt: iso(p.created_at)!,
});

export async function listPayouts(
  db: Db,
  input: { status?: PayoutRow["status"]; sellerId?: string; q?: string; from?: string; to?: string; page: number; pageSize: number },
) {
  const q = input.q?.trim();
  const where = sql`where true
    ${input.status ? sql`and p.status = ${input.status}` : sql``}
    ${input.sellerId ? sql`and p.seller_id = ${input.sellerId}` : sql``}
    ${input.from || input.to ? sql`and ${inRange(sql`p.created_at`, indiaRange(input.from, input.to, 3650))}` : sql``}
    ${q ? sql`and (coalesce(st.name, se.display_name) ilike ${like(q)} or coalesce(r.run_no, '') ilike ${like(q)} or coalesce(p.utr, '') ilike ${like(q)})` : sql``}`;
  const [rows, totals] = await Promise.all([
    db.execute<PayoutDb>(sql`${PAYOUT_SELECT} ${where} order by p.created_at desc, shop_name limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    db.execute<{ n: number; paid: string }>(sql`
      select count(*)::int as n, coalesce(sum(p.net_paise) filter (where p.status = 'paid'), 0) as paid ${PAYOUT_FROM} ${where}`),
  ]);
  return {
    items: rows.rows.map(toPayoutRow),
    totals: { paidPaise: n(totals.rows[0]!.paid) },
    total: totals.rows[0]!.n,
    page: input.page,
    pageSize: input.pageSize,
  };
}

export async function payoutsOfRun(db: Db, runId: string) {
  const r = await db.execute<PayoutDb>(sql`${PAYOUT_SELECT} where p.run_id = ${runId} order by shop_name`);
  return r.rows.map(toPayoutRow);
}

export async function getPayout(db: Db, id: string) {
  const r = await db.execute<PayoutDb>(sql`${PAYOUT_SELECT} where p.id = ${id}`);
  const p = r.rows[0];
  return p ? { ...toPayoutRow(p), provider: p.provider } : null;
}

export async function payoutItems(db: Db, payoutId: string) {
  const r = await db.execute<{
    seller_order_id: string;
    order_id: string;
    sub_order_no: string;
    delivered_at: Date | null;
    gross_paise: string;
    commission_paise: string;
    taxes_paise: string;
    payment_fee_paise: string;
    adjustments_paise: string;
    net_paise: string;
  }>(sql`
    select pi.seller_order_id, so.order_id, so.sub_order_no, so.delivered_at, pi.gross_paise, pi.commission_paise, pi.taxes_paise, pi.payment_fee_paise,
      pi.adjustments_paise, pi.net_paise
    from payout_items pi join seller_orders so on so.id = pi.seller_order_id where pi.payout_id = ${payoutId} order by so.delivered_at, so.sub_order_no`);
  return r.rows.map((i) => ({
    sellerOrderId: i.seller_order_id,
    orderId: i.order_id,
    subOrderNo: i.sub_order_no,
    deliveredAt: iso(i.delivered_at),
    grossPaise: n(i.gross_paise),
    commissionPaise: n(i.commission_paise),
    taxesPaise: n(i.taxes_paise),
    paymentFeePaise: n(i.payment_fee_paise),
    adjustmentsPaise: n(i.adjustments_paise),
    netPaise: n(i.net_paise),
  }));
}

// Holds and adjustments -----------------------------------------------------------------------------------------------------

export async function listHolds(db: Db, input: { status: "active" | "released" | "all"; q?: string; sellerId?: string; page: number; pageSize: number }) {
  const q = input.q?.trim();
  const from = sql`
    from payout_holds h join sellers se on se.id = h.seller_id ${STORE_NAME}
    left join seller_orders so on so.id = h.seller_order_id
    left join users cu on cu.id = h.created_by left join users ru on ru.id = h.released_by
    where true
    ${input.status === "active" ? sql`and h.released_at is null` : input.status === "released" ? sql`and h.released_at is not null` : sql``}
    ${input.sellerId ? sql`and h.seller_id = ${input.sellerId}` : sql``}
    ${q ? sql`and (coalesce(st.name, se.display_name) ilike ${like(q)} or coalesce(so.sub_order_no, '') ilike ${like(q)} or h.reason ilike ${like(q)})` : sql``}`;
  const [rows, count] = await Promise.all([
    db.execute<{
      id: string;
      seller_id: string;
      shop_name: string;
      seller_order_id: string | null;
      order_id: string | null;
      sub_order_no: string | null;
      reason: string;
      created_by: string | null;
      created_at: Date;
      released_by: string | null;
      released_at: Date | null;
      release_note: string | null;
    }>(sql`
      select h.id, h.seller_id, coalesce(st.name, se.display_name) as shop_name, h.seller_order_id, so.order_id, so.sub_order_no, h.reason,
        cu.name as created_by, h.created_at, ru.name as released_by, h.released_at, h.release_note
      ${from} order by h.released_at is not null, h.created_at desc
      limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    db.execute<{ n: number }>(sql`select count(*)::int as n ${from}`),
  ]);
  return {
    rows: rows.rows.map(
      (h): Omit<MoneyHoldRow, "amountPaise"> => ({
        id: h.id,
        sellerId: h.seller_id,
        shopName: h.shop_name,
        sellerOrderId: h.seller_order_id,
        orderId: h.order_id,
        subOrderNo: h.sub_order_no,
        reason: h.reason,
        createdBy: h.created_by,
        createdAt: iso(h.created_at)!,
        releasedBy: h.released_by,
        releasedAt: iso(h.released_at),
        releaseNote: h.release_note,
      }),
    ),
    total: count.rows[0]!.n,
  };
}

export async function listAdjustments(db: Db, input: { sellerId?: string; page: number; pageSize: number }) {
  const from = sql`
    from journal_entries e join ledger_lines l on l.entry_id = e.id join ledger_accounts a on a.id = l.account_id and a.code like 'seller_payable:%'
    join sellers se on se.id = a.seller_id ${STORE_NAME}
    where e.kind = 'adjustment' ${input.sellerId ? sql`and a.seller_id = ${input.sellerId}` : sql``}`;
  const [rows, count, pending] = await Promise.all([
    db.execute<{
      id: string;
      seller_id: string;
      shop_name: string;
      ref_type: string;
      ref_id: string;
      memo: string | null;
      occurred_at: Date;
      debit_paise: string;
      credit_paise: string;
      requested_by: string | null;
      approved_by: string | null;
      reversed_by: string | null;
    }>(sql`
      select e.id, a.seller_id, coalesce(st.name, se.display_name) as shop_name, e.ref_type, e.ref_id, e.memo, e.created_at as occurred_at, l.debit_paise, l.credit_paise,
        coalesce((select u.name from approval_requests ar join users u on u.id = ar.requested_by
            where ar.kind = 'ledger_adjustment' and ar.status = 'executed'
              and ((e.ref_type = 'adjustment' and ar.id = e.ref_id) or (e.ref_type = 'adjustment_reversal' and ar.payload->>'reversesEntryId' = e.ref_id::text)) limit 1),
          (select u.name from audit_logs al join users u on u.id = al.actor_id where al.entity_type = 'journal_entry' and al.entity_id = e.id::text limit 1)) as requested_by,
        coalesce((select u.name from approval_requests ar join users u on u.id = ar.decided_by
            where ar.kind = 'ledger_adjustment' and ar.status = 'executed'
              and ((e.ref_type = 'adjustment' and ar.id = e.ref_id) or (e.ref_type = 'adjustment_reversal' and ar.payload->>'reversesEntryId' = e.ref_id::text)) limit 1),
          (select u.name from audit_logs al join users u on u.id = al.actor_id where al.entity_type = 'journal_entry' and al.entity_id = e.id::text limit 1)) as approved_by,
        (select r.id from journal_entries r where r.ref_type = 'adjustment_reversal' and r.ref_id = e.id limit 1) as reversed_by
      ${from} order by e.created_at desc limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    db.execute<{ n: number }>(sql`select count(*)::int as n ${from}`),
    db.execute<{
      id: string;
      payload: { sellerId: string; direction: "credit" | "debit"; amountPaise: number; reason: string; reversesEntryId?: string | null };
      requested_by: string | null;
      requested_at: Date;
      expires_at: Date;
      shop_name: string | null;
    }>(sql`
      select ar.id, ar.payload, u.name as requested_by, ar.requested_at, ar.expires_at,
        (select coalesce(st.name, se.display_name) from sellers se ${STORE_NAME} where se.id = (ar.payload->>'sellerId')::uuid) as shop_name
      from approval_requests ar left join users u on u.id = ar.requested_by
      where ar.kind = 'ledger_adjustment' and ar.status = 'pending' and ar.expires_at > now()
        ${input.sellerId ? sql`and ar.payload->>'sellerId' = ${input.sellerId}` : sql``}
      order by ar.requested_at desc limit 100`),
  ]);
  const items: AdjustmentRow[] = rows.rows.map((x) => {
    const credit = n(x.credit_paise);
    return {
      entryId: x.id,
      sellerId: x.seller_id,
      shopName: x.shop_name,
      direction: credit > 0 ? "credit" : "debit",
      amountPaise: credit > 0 ? credit : n(x.debit_paise),
      reason: (x.memo ?? "").replace(/^Reversal: /, ""),
      requestedBy: x.requested_by,
      approvedBy: x.approved_by,
      at: iso(x.occurred_at)!,
      reversesEntryId: x.ref_type === "adjustment_reversal" ? x.ref_id : null,
      reversedByEntryId: x.reversed_by,
    };
  });
  const waiting: PendingAdjustment[] = pending.rows.map((p) => ({
    approvalId: p.id,
    sellerId: p.payload.sellerId,
    shopName: p.shop_name ?? "",
    direction: p.payload.direction,
    amountPaise: p.payload.amountPaise,
    reason: p.payload.reason,
    reversesEntryId: p.payload.reversesEntryId ?? null,
    requestedBy: p.requested_by,
    requestedAt: iso(p.requested_at)!,
    expiresAt: iso(p.expires_at)!,
  }));
  return { items, pending: waiting, total: count.rows[0]!.n, page: input.page, pageSize: input.pageSize };
}

// Commission ------------------------------------------------------------------------------------------------------------------

/** Splits `total` over weights in whole paise that add up exactly (largest remainder). */
export function allocate(total: number, weights: number[]): number[] {
  if (!weights.length) return [];
  const clean = weights.map((x) => Math.max(0, x));
  const sum = clean.reduce((a, b) => a + b, 0);
  const w = sum > 0 ? clean : clean.map(() => 1);
  const s = sum > 0 ? sum : w.length;
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const raw = w.map((x) => (abs * x) / s);
  const out = raw.map(Math.floor);
  let left = abs - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left <= 0) break;
    out[i]!++;
    left--;
  }
  return out.map((x) => x * sign);
}

export async function commissionEarned(
  db: Db,
  input: { by: "day" | "seller" | "category" | "order"; from?: string; to?: string; page: number; pageSize: number },
) {
  const range = indiaRange(input.from, input.to);
  const per = await db.execute<{
    so_id: string;
    order_id: string;
    sub_order_no: string;
    seller_id: string;
    shop_name: string;
    day: string;
    sale: boolean;
    gross: string;
    commission: string;
    gst: string;
    fee: string;
    fee_gst: string;
  }>(sql`
    with ent as (${ENTRY_SO})
    select ent.so_id, so.order_id, so.sub_order_no, so.seller_id, coalesce(st.name, se.display_name) as shop_name,
      to_char((ent.occurred_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as day,
      bool_or(ent.kind in ('capture', 'cod_collect')) as sale,
      sum(case when a.code like 'seller_payable:%' or a.code in ${SELLER_GROSS_CODES} then l.credit_paise - l.debit_paise else 0 end) as gross,
      sum(case when a.code = 'commission_revenue' then l.credit_paise - l.debit_paise else 0 end) as commission,
      sum(case when a.code = 'gst_output' then l.credit_paise - l.debit_paise else 0 end) as gst,
      sum(case when a.code = 'payment_fee_revenue' then l.credit_paise - l.debit_paise else 0 end) as fee,
      sum(case when a.code = 'payment_fee_gst' then l.credit_paise - l.debit_paise else 0 end) as fee_gst
    from ent join ledger_lines l on l.entry_id = ent.id join ledger_accounts a on a.id = l.account_id
    join seller_orders so on so.id = ent.so_id join sellers se on se.id = so.seller_id ${STORE_NAME}
    where ${inRange(sql`ent.occurred_at`, range)}
    group by ent.so_id, so.order_id, so.sub_order_no, so.seller_id, st.name, se.display_name, 6`);
  const lines = per.rows.map((x) => ({ ...x, gross: n(x.gross), commission: n(x.commission), gst: n(x.gst), fee: n(x.fee), feeGst: n(x.fee_gst) }));
  const groups = new Map<string, CommissionRow & { orderSet: Set<string> }>();
  const add = (key: string, label: string, href: string | null, soId: string, sale: boolean, g: number, c: number, t: number, f = 0, fg = 0) => {
    const row = groups.get(key) ?? {
      key,
      label,
      href,
      orders: 0,
      grossPaise: 0,
      commissionPaise: 0,
      gstPaise: 0,
      paymentFeePaise: 0,
      paymentFeeGstPaise: 0,
      orderSet: new Set<string>(),
    };
    if (sale) row.orderSet.add(soId);
    row.grossPaise += g;
    row.commissionPaise += c;
    row.gstPaise += t;
    row.paymentFeePaise += f;
    row.paymentFeeGstPaise += fg;
    groups.set(key, row);
  };
  if (input.by === "category") {
    const ids = [...new Set(lines.map((l) => l.so_id))];
    const items = ids.length
      ? await db.execute<{ seller_order_id: string; category_path: string; commission_paise: string; line_total_paise: string }>(sql`
          select seller_order_id, category_path, commission_paise, line_total_paise from order_items
          where seller_order_id in (select (jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))::uuid) order by id`)
      : { rows: [] as { seller_order_id: string; category_path: string; commission_paise: string; line_total_paise: string }[] };
    const cats = await db.execute<{ path: string; name: string }>(sql`select path::text as path, name from categories where nlevel(path) = 1`);
    const catName = new Map(cats.rows.map((c) => [c.path, c.name]));
    const bySo = new Map<string, { top: string; c: number; v: number }[]>();
    for (const i of items.rows) {
      const top = i.category_path.split(".")[0] ?? i.category_path;
      const list = bySo.get(i.seller_order_id) ?? [];
      list.push({ top, c: n(i.commission_paise), v: n(i.line_total_paise) });
      bySo.set(i.seller_order_id, list);
    }
    for (const l of lines) {
      const parts = bySo.get(l.so_id) ?? [{ top: "other", c: 1, v: 1 }];
      const cw = parts.map((p) => p.c);
      const vw = parts.map((p) => p.v);
      const weights = cw.some((x) => x > 0) ? cw : vw;
      const cs = allocate(l.commission, weights);
      const gs = allocate(l.gst, weights);
      const vs = allocate(l.gross, vw);
      // The payment fee is on the whole sale, so it splits by sale value.
      const fs = allocate(l.fee, vw);
      const fgs = allocate(l.feeGst, vw);
      parts.forEach((p, i) =>
        add(p.top, catName.get(p.top) ?? p.top.replaceAll("_", " "), null, l.so_id, l.sale, vs[i]!, cs[i]!, gs[i]!, fs[i]!, fgs[i]!),
      );
    }
  } else {
    for (const l of lines) {
      if (input.by === "day") add(l.day, l.day, null, l.so_id, l.sale, l.gross, l.commission, l.gst, l.fee, l.feeGst);
      else if (input.by === "seller")
        add(l.seller_id, l.shop_name, `/sellers/${l.seller_id}`, l.so_id, l.sale, l.gross, l.commission, l.gst, l.fee, l.feeGst);
      else add(l.so_id, l.sub_order_no, `/orders/${l.order_id}`, l.so_id, l.sale, l.gross, l.commission, l.gst, l.fee, l.feeGst);
    }
  }
  const all = [...groups.values()].map(({ orderSet, ...r }) => ({ ...r, orders: orderSet.size }));
  all.sort((a, b) => (input.by === "day" ? b.key.localeCompare(a.key) : b.commissionPaise - a.commissionPaise || a.label.localeCompare(b.label)));
  const totals = lines.reduce(
    (t, l) => ({
      grossPaise: t.grossPaise + l.gross,
      commissionPaise: t.commissionPaise + l.commission,
      gstPaise: t.gstPaise + l.gst,
      paymentFeePaise: t.paymentFeePaise + l.fee,
      paymentFeeGstPaise: t.paymentFeeGstPaise + l.feeGst,
    }),
    { grossPaise: 0, commissionPaise: 0, gstPaise: 0, paymentFeePaise: 0, paymentFeeGstPaise: 0 },
  );
  const orders = new Set(lines.filter((l) => l.sale).map((l) => l.so_id)).size;
  const ledger = await db.execute<{ balance: string | null; period: string | null }>(sql`
    select (select balance_paise from ledger_accounts where code = 'commission_revenue') as balance,
      (select sum(l.credit_paise - l.debit_paise) from ledger_lines l join ledger_accounts a on a.id = l.account_id and a.code = 'commission_revenue'
        join journal_entries e on e.id = l.entry_id where ${inRange(sql`e.created_at`, range)}) as period`);
  return {
    rows: all.slice((input.page - 1) * input.pageSize, input.page * input.pageSize),
    allRows: all,
    totals: {
      orders,
      ...totals,
      rateBps: totals.grossPaise > 0 ? Math.round((totals.commissionPaise * 10_000) / totals.grossPaise) : 0,
    },
    ledger: { account: "commission_revenue" as const, balancePaise: n(ledger.rows[0]?.balance), periodPaise: n(ledger.rows[0]?.period) },
    from: range.from,
    to: range.to,
    total: all.length,
    page: input.page,
    pageSize: input.pageSize,
  };
}

// Ledger ------------------------------------------------------------------------------------------------------------------------

/** Every entry balances and every account's balance equals the sum of its lines. */
export async function ledgerIsBalanced(db: Db): Promise<boolean> {
  const r = await db.execute<{ bad_entries: number; drift: number }>(sql`
    select
      (select count(*)::int from (select e.id from journal_entries e join ledger_lines l on l.entry_id = e.id group by e.id
        having sum(l.debit_paise) <> sum(l.credit_paise)) x) as bad_entries,
      (select count(*)::int from ledger_accounts a where a.balance_paise <> (
        select coalesce(sum(case when a.type in ('asset', 'expense') then l.debit_paise - l.credit_paise else l.credit_paise - l.debit_paise end), 0)
        from ledger_lines l where l.account_id = a.id)) as drift`);
  return r.rows[0]!.bad_entries === 0 && r.rows[0]!.drift === 0;
}

type AccountType = "asset" | "liability" | "revenue" | "expense";
/** The accounts every marketplace has; always listed, even at zero. */
const KNOWN: [string, AccountType][] = [
  ["platform_cash", "asset"],
  ["gateway_clearing", "asset"],
  ["cod_receivable", "asset"],
  ["seller_payable", "liability"],
  ["gst_output", "liability"],
  ["payment_fee_gst", "liability"],
  ["tcs_payable", "liability"],
  ["tds_payable", "liability"],
  ["commission_revenue", "revenue"],
  ["payment_fee_revenue", "revenue"],
];

export async function ledgerAccounts(db: Db) {
  const [accounts, totals, balanced] = await Promise.all([
    db.execute<{ code: string; type: AccountType; balance: string; accounts: number }>(sql`
      select case when code like 'seller_payable:%' then 'seller_payable' else code end as code, min(type) as type,
        sum(balance_paise) as balance, count(*)::int as accounts
      from ledger_accounts group by 1`),
    db.execute<{ debits: string; credits: string; entries: number }>(sql`
      select coalesce(sum(debit_paise), 0) as debits, coalesce(sum(credit_paise), 0) as credits, (select count(*)::int from journal_entries) as entries from ledger_lines`),
    ledgerIsBalanced(db),
  ]);
  const rows = accounts.rows.map((a) => ({ code: a.code, type: a.type, balancePaise: n(a.balance), accounts: a.accounts }));
  for (const [code, type] of KNOWN) if (!rows.some((r) => r.code === code)) rows.push({ code, type, balancePaise: 0, accounts: 0 });
  const TYPE_ORDER: Record<AccountType, number> = { asset: 0, liability: 1, revenue: 2, expense: 3 };
  const known = (c: string) => {
    const i = KNOWN.findIndex((k) => k[0] === c);
    return i < 0 ? 99 : i;
  };
  rows.sort((a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || known(a.code) - known(b.code) || a.code.localeCompare(b.code));
  const t = totals.rows[0]!;
  return { accounts: rows, debitsPaise: n(t.debits), creditsPaise: n(t.credits), balanced, entries: t.entries };
}

export async function sellerAccounts(db: Db, input: { q?: string; page: number; pageSize: number }) {
  const q = input.q?.trim();
  const from = sql`
    from ledger_accounts a join sellers se on se.id = a.seller_id ${STORE_NAME}
    where a.code like 'seller_payable:%' ${q ? sql`and coalesce(st.name, se.display_name) ilike ${like(q)}` : sql``}`;
  const [rows, count] = await Promise.all([
    db.execute<{ seller_id: string; shop_name: string; balance_paise: string }>(sql`
      select se.id as seller_id, coalesce(st.name, se.display_name) as shop_name, a.balance_paise ${from}
      order by a.balance_paise desc, shop_name limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    db.execute<{ n: number }>(sql`select count(*)::int as n ${from}`),
  ]);
  return {
    items: rows.rows.map((r) => ({ sellerId: r.seller_id, shopName: r.shop_name, balancePaise: n(r.balance_paise) })),
    total: count.rows[0]!.n,
    page: input.page,
    pageSize: input.pageSize,
  };
}

type EntryDb = {
  id: string;
  kind: JournalEntryRow["kind"];
  ref_type: string;
  ref_id: string;
  memo: string | null;
  occurred_at: Date;
  idempotency_key: string;
  ref_label: string | null;
  ref_href: string | null;
};
const ENTRY_SELECT = sql`
  select e.id, e.kind, e.ref_type, e.ref_id, e.memo, e.created_at as occurred_at, e.idempotency_key,
    case e.ref_type
      when 'seller_order' then (select so.sub_order_no from seller_orders so where so.id = e.ref_id)
      when 'refund' then (select so.sub_order_no from refunds rf join seller_orders so on so.id = rf.seller_order_id where rf.id = e.ref_id)
      when 'payout' then (select coalesce(r.run_no, 'Payout') || ' · ' || coalesce(st.name, se.display_name) from payouts p left join payout_runs r on r.id = p.run_id
        join sellers se on se.id = p.seller_id ${STORE_NAME} where p.id = e.ref_id)
      when 'cod_deposit' then 'D-' || upper(right(replace(e.ref_id::text, '-', ''), 8))
      when 'adjustment' then 'ADJ-' || upper(right(replace(e.id::text, '-', ''), 6))
      when 'adjustment_reversal' then 'ADJ-' || upper(right(replace(e.ref_id::text, '-', ''), 6))
      else null end as ref_label,
    case e.ref_type
      when 'seller_order' then (select '/orders/' || so.order_id from seller_orders so where so.id = e.ref_id)
      when 'refund' then (select '/orders/' || so.order_id from refunds rf join seller_orders so on so.id = rf.seller_order_id where rf.id = e.ref_id)
      when 'payout' then '/money/payouts/' || e.ref_id
      when 'cod_deposit' then '/money/cod'
      when 'adjustment' then '/money/adjustments?tab=adjustments'
      when 'adjustment_reversal' then '/money/adjustments?tab=adjustments'
      else null end as ref_href
  from journal_entries e`;

async function withLines(db: Db, entries: EntryDb[]): Promise<JournalEntryRow[]> {
  if (!entries.length) return [];
  const lines = await db.execute<{ entry_id: string; code: string; seller_id: string | null; shop_name: string | null; debit_paise: string; credit_paise: string }>(sql`
    select l.entry_id, a.code, a.seller_id, coalesce(st.name, se.display_name) as shop_name, l.debit_paise, l.credit_paise
    from ledger_lines l join ledger_accounts a on a.id = l.account_id left join sellers se on se.id = a.seller_id ${STORE_NAME}
    where l.entry_id in (select (jsonb_array_elements_text(${JSON.stringify(entries.map((e) => e.id))}::jsonb))::uuid)
    order by l.entry_id, l.debit_paise desc, a.code`);
  const by = new Map<string, JournalEntryRow["lines"]>();
  for (const l of lines.rows) {
    const list = by.get(l.entry_id) ?? [];
    list.push({
      account: l.code.startsWith("seller_payable:") ? "seller_payable" : l.code,
      sellerId: l.seller_id,
      shopName: l.shop_name,
      debitPaise: n(l.debit_paise),
      creditPaise: n(l.credit_paise),
    });
    by.set(l.entry_id, list);
  }
  return entries.map((e) => {
    const ls = by.get(e.id) ?? [];
    return {
      id: e.id,
      kind: e.kind,
      refType: e.ref_type,
      refId: e.ref_id,
      refLabel: e.ref_label ?? e.ref_type.replaceAll("_", " "),
      refHref: e.ref_href,
      memo: e.memo,
      amountPaise: ls.reduce((t, l) => t + l.debitPaise, 0),
      occurredAt: iso(e.occurred_at)!,
      lines: ls,
    };
  });
}

export async function journal(
  db: Db,
  input: { account?: string; kind?: JournalEntryRow["kind"]; q?: string; from?: string; to?: string; page: number; pageSize: number },
) {
  const q = input.q?.trim();
  const acct = input.account?.trim();
  const where = sql`where true
    ${input.kind ? sql`and e.kind = ${input.kind}` : sql``}
    ${input.from || input.to ? sql`and ${inRange(sql`e.created_at`, indiaRange(input.from, input.to, 3650))}` : sql``}
    ${
      acct
        ? sql`and exists (select 1 from ledger_lines l join ledger_accounts a on a.id = l.account_id where l.entry_id = e.id and ${
            acct === "seller_payable" ? sql`a.code like 'seller_payable:%'` : sql`a.code = ${acct}`
          })`
        : sql``
    }
    ${
      q
        ? sql`and (coalesce(e.memo, '') ilike ${like(q)} or e.idempotency_key ilike ${like(q)}
            or exists (select 1 from seller_orders so where so.id = e.ref_id and so.sub_order_no ilike ${like(q)})
            or exists (select 1 from refunds rf join seller_orders so on so.id = rf.seller_order_id where rf.id = e.ref_id and so.sub_order_no ilike ${like(q)})
            or exists (select 1 from payouts p join payout_runs r on r.id = p.run_id where p.id = e.ref_id and (r.run_no ilike ${like(q)} or coalesce(p.utr, '') ilike ${like(q)})))`
        : sql``
    }`;
  const [rows, count] = await Promise.all([
    db.execute<EntryDb>(sql`${ENTRY_SELECT} ${where} order by e.created_at desc, e.id desc limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    db.execute<{ n: number }>(sql`select count(*)::int as n from journal_entries e ${where}`),
  ]);
  return { items: await withLines(db, rows.rows), total: count.rows[0]!.n, page: input.page, pageSize: input.pageSize };
}

export async function journalEntry(db: Db, id: string) {
  const r = await db.execute<EntryDb>(sql`${ENTRY_SELECT} where e.id = ${id}`);
  const e = r.rows[0];
  if (!e) return null;
  const [row] = await withLines(db, [e]);
  const related = await db.execute<{ id: string; kind: JournalEntryRow["kind"]; memo: string | null; occurred_at: Date }>(sql`
    select x.id, x.kind, x.memo, x.created_at as occurred_at from journal_entries x
    where x.id <> ${id} and (
      (x.ref_type = 'adjustment_reversal' and x.ref_id = ${id})
      or (${e.ref_type} = 'adjustment_reversal' and x.id = ${e.ref_id})
      or (${e.ref_type} = 'seller_order' and x.ref_type = 'refund' and x.ref_id in (select id from refunds where seller_order_id = ${e.ref_id}))
      or (${e.ref_type} = 'refund' and x.ref_type = 'seller_order' and x.ref_id = (select seller_order_id from refunds where id = ${e.ref_id}))
    ) order by x.created_at limit 20`);
  return {
    ...row!,
    idempotencyKey: e.idempotency_key,
    related: related.rows.map((x) => ({ id: x.id, kind: x.kind, memo: x.memo, occurredAt: iso(x.occurred_at)! })),
  };
}

// Reconciliation ---------------------------------------------------------------------------------------------------------------

type ReconDb = {
  id: string;
  source: ReconciliationRow["source"];
  kind: ReconciliationRow["kind"];
  provider_ref: string;
  order_id: string | null;
  order_no: string | null;
  payout_id: string | null;
  expected_paise: string | null;
  actual_paise: string | null;
  details: { summary?: string } | null;
  status: ReconciliationRow["status"];
  resolved_by: string | null;
  resolved_at: Date | null;
  resolution_note: string | null;
  detected_at: Date;
  last_seen_at: Date;
};
const RECON_SELECT = sql`
  select ri.id, ri.source, ri.kind, ri.provider_ref, ri.order_id, o.order_no, ri.payout_id, ri.expected_paise, ri.actual_paise, ri.details,
    ri.status, u.name as resolved_by, ri.resolved_at, ri.resolution_note, ri.detected_at, ri.last_seen_at
  from reconciliation_items ri left join orders o on o.id = ri.order_id left join users u on u.id = ri.resolved_by`;
const toReconRow = (r: ReconDb): ReconciliationRow => ({
  id: r.id,
  source: r.source,
  kind: r.kind,
  providerRef: r.provider_ref,
  orderId: r.order_id,
  orderNo: r.order_no,
  payoutId: r.payout_id,
  expectedPaise: r.expected_paise === null ? null : n(r.expected_paise),
  actualPaise: r.actual_paise === null ? null : n(r.actual_paise),
  summary: r.details?.summary ?? r.kind.replaceAll("_", " "),
  status: r.status,
  resolvedBy: r.resolved_by,
  resolvedAt: iso(r.resolved_at),
  resolutionNote: r.resolution_note,
  detectedAt: iso(r.detected_at)!,
  lastSeenAt: iso(r.last_seen_at)!,
});

export async function getReconItem(db: Db, id: string) {
  const r = await db.execute<ReconDb>(sql`${RECON_SELECT} where ri.id = ${id}`);
  return r.rows[0] ? toReconRow(r.rows[0]) : null;
}

export async function listReconciliation(
  db: Db,
  input: { status: ReconciliationRow["status"]; source?: ReconciliationRow["source"]; page: number; pageSize: number },
) {
  const where = sql`where ri.status = ${input.status} ${input.source ? sql`and ri.source = ${input.source}` : sql``}`;
  const [rows, counts, last] = await Promise.all([
    db.execute<ReconDb>(sql`${RECON_SELECT} ${where} order by ri.detected_at desc limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    db.execute<{ status: ReconciliationRow["status"]; n: number }>(sql`
      select status, count(*)::int as n from reconciliation_items ${input.source ? sql`where source = ${input.source}` : sql``} group by status`),
    db.execute<{ value: { at?: string } }>(sql`select value from settings where key = 'reconciliation_last_run'`),
  ]);
  const c = { open: 0, resolved: 0, ignored: 0 };
  for (const r of counts.rows) c[r.status] = r.n;
  return {
    items: rows.rows.map(toReconRow),
    counts: c,
    lastRunAt: last.rows[0]?.value?.at ?? null,
    total: c[input.status],
    page: input.page,
    pageSize: input.pageSize,
  };
}

// COD cash ------------------------------------------------------------------------------------------------------------------------

export async function codReport(db: Db, input: { from?: string; to?: string }) {
  const range = indiaRange(input.from, input.to, 14);
  const [days, riders, deposits] = await Promise.all([
    db.execute<{ day: string; rider_id: string; rider_name: string | null; orders: number; collected: string; deposited: string }>(sql`
      select to_char((c.collected_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as day, c.rider_user_id as rider_id, u.name as rider_name,
        count(*)::int as orders, sum(c.amount_paise) as collected, coalesce(sum(c.amount_paise) filter (where c.deposited_at is not null), 0) as deposited
      from cod_collections c left join users u on u.id = c.rider_user_id
      where ${inRange(sql`c.collected_at`, range)}
      group by 1, 2, 3 order by 1 desc, 3`),
    db.execute<{ rider_id: string; rider_name: string | null; orders: number; outstanding: string; oldest: Date | null }>(sql`
      select c.rider_user_id as rider_id, u.name as rider_name, count(*)::int as orders, sum(c.amount_paise) as outstanding, min(c.collected_at) as oldest
      from cod_collections c left join users u on u.id = c.rider_user_id where c.deposited_at is null
      group by 1, 2 order by outstanding desc`),
    db.execute<{ ref_id: string; occurred_at: Date; expected: string; counted: string; rider_name: string | null; orders: number; recorded_by: string | null }>(sql`
      select e.ref_id, e.created_at as occurred_at,
        (select coalesce(sum(l.credit_paise), 0) from ledger_lines l join ledger_accounts a on a.id = l.account_id and a.code = 'cod_receivable' where l.entry_id = e.id) as expected,
        (select coalesce(sum(l.debit_paise), 0) from ledger_lines l join ledger_accounts a on a.id = l.account_id and a.code = 'platform_cash' where l.entry_id = e.id) as counted,
        (select u.name from cod_collections c join users u on u.id = c.rider_user_id where c.deposit_ref = e.ref_id::text limit 1) as rider_name,
        (select count(*)::int from cod_collections c where c.deposit_ref = e.ref_id::text) as orders,
        (select u.name from audit_logs al join users u on u.id = al.actor_id where al.entity_type = 'cod_deposit' and al.entity_id = e.ref_id::text limit 1) as recorded_by
      from journal_entries e where e.ref_type = 'cod_deposit' and ${inRange(sql`e.created_at`, range)}
      order by e.created_at desc limit 200`),
  ]);
  const dayRows = days.rows.map((d) => ({
    date: d.day,
    riderId: d.rider_id,
    riderName: d.rider_name ?? "Rider",
    orders: d.orders,
    collectedPaise: n(d.collected),
    depositedPaise: n(d.deposited),
    outstandingPaise: n(d.collected) - n(d.deposited),
  }));
  const depositRows = deposits.rows.map((d) => ({
    id: d.ref_id,
    ref: depositRef(d.ref_id),
    riderName: d.rider_name ?? "Rider",
    at: iso(d.occurred_at)!,
    orders: d.orders,
    expectedPaise: n(d.expected),
    countedPaise: n(d.counted),
    differencePaise: n(d.counted) - n(d.expected),
    recordedBy: d.recorded_by,
  }));
  return {
    days: dayRows,
    riders: riders.rows.map((r) => ({
      riderId: r.rider_id,
      riderName: r.rider_name ?? "Rider",
      orders: r.orders,
      outstandingPaise: n(r.outstanding),
      oldestAt: iso(r.oldest),
    })),
    deposits: depositRows,
    totals: {
      collectedPaise: dayRows.reduce((t, d) => t + d.collectedPaise, 0),
      depositedPaise: dayRows.reduce((t, d) => t + d.depositedPaise, 0),
      outstandingPaise: riders.rows.reduce((t, r) => t + n(r.outstanding), 0),
      differencePaise: depositRows.reduce((t, d) => t + d.differencePaise, 0),
    },
    from: range.from,
    to: range.to,
  };
}

export async function codPending(db: Db, riderId: string) {
  const r = await db.execute<{ id: string; seller_order_id: string; order_id: string; sub_order_no: string; amount_paise: string; collected_at: Date }>(sql`
    select c.id, c.seller_order_id, so.order_id, so.sub_order_no, c.amount_paise, c.collected_at
    from cod_collections c join seller_orders so on so.id = c.seller_order_id
    where c.rider_user_id = ${riderId} and c.deposited_at is null order by c.collected_at`);
  return r.rows.map((x) => ({
    id: x.id,
    sellerOrderId: x.seller_order_id,
    orderId: x.order_id,
    subOrderNo: x.sub_order_no,
    amountPaise: n(x.amount_paise),
    collectedAt: iso(x.collected_at)!,
  }));
}

// Tax ----------------------------------------------------------------------------------------------------------------------------------

/** "NKC2612-A1B2C3": the commission invoice NEIKart issues a seller for a month. Stable, unique, ≤ 16 characters (GST). */
export const commissionInvoiceNo = (month: string, sellerId: string) =>
  `NKC${month.slice(2, 4)}${month.slice(5, 7)}-${sellerId.replaceAll("-", "").slice(-6).toUpperCase()}`;

export async function taxReport(db: Db, monthIn?: string): Promise<MoneyTax> {
  const { month, from, to } = monthRange(monthIn);
  const range = { from, to };
  const [per, ledger] = await Promise.all([
    db.execute<{
      seller_id: string;
      shop_name: string;
      gstin: string | null;
      pan_last4: string | null;
      tds_exempt: boolean;
      orders: number;
      gross: string;
      returns: string;
      tcs: string;
      tds: string;
      commission: string;
      gst: string;
      fee: string;
      fee_gst: string;
    }>(sql`
      with ent as (${ENTRY_SO}),
      x as (
        select so.seller_id, ent.so_id, ent.kind,
          sum(case when a.code like 'seller_payable:%' or a.code in ${SELLER_GROSS_CODES} then l.credit_paise - l.debit_paise else 0 end) as value,
          sum(case when a.code = 'tcs_payable' then l.credit_paise - l.debit_paise else 0 end) as tcs,
          sum(case when a.code = 'tds_payable' then l.credit_paise - l.debit_paise else 0 end) as tds,
          sum(case when a.code = 'commission_revenue' then l.credit_paise - l.debit_paise else 0 end) as commission,
          sum(case when a.code = 'gst_output' then l.credit_paise - l.debit_paise else 0 end) as gst,
          sum(case when a.code = 'payment_fee_revenue' then l.credit_paise - l.debit_paise else 0 end) as fee,
          sum(case when a.code = 'payment_fee_gst' then l.credit_paise - l.debit_paise else 0 end) as fee_gst
        from ent join ledger_lines l on l.entry_id = ent.id join ledger_accounts a on a.id = l.account_id
        join seller_orders so on so.id = ent.so_id
        where ${inRange(sql`ent.occurred_at`, range)}
        group by so.seller_id, ent.so_id, ent.kind
      )
      select se.id as seller_id, coalesce(st.name, se.display_name) as shop_name, se.gstin, se.pan_last4, se.tds_exempt,
        count(distinct x.so_id) filter (where x.kind <> 'refund')::int as orders,
        coalesce(sum(x.value) filter (where x.kind <> 'refund'), 0) as gross,
        coalesce(-sum(x.value) filter (where x.kind = 'refund'), 0) as returns,
        sum(x.tcs) as tcs, sum(x.tds) as tds, sum(x.commission) as commission, sum(x.gst) as gst,
        sum(x.fee) as fee, sum(x.fee_gst) as fee_gst
      from x join sellers se on se.id = x.seller_id ${STORE_NAME}
      where not se.is_platform_owned
      group by se.id, st.name, se.display_name, se.gstin, se.pan_last4, se.tds_exempt
      order by shop_name`),
    db.execute<{ code: string; balance_paise: string }>(sql`
      select code, balance_paise from ledger_accounts where code in ('tcs_payable', 'tds_payable', 'gst_output', 'payment_fee_gst')`),
  ]);
  const bal = (code: string) => n(ledger.rows.find((r) => r.code === code)?.balance_paise);
  const rows = per.rows;
  return {
    month,
    from,
    to,
    tcs: rows.map((r) => ({
      sellerId: r.seller_id,
      shopName: r.shop_name,
      gstin: r.gstin,
      grossPaise: Math.max(0, n(r.gross)),
      returnsPaise: Math.max(0, n(r.returns)),
      netPaise: n(r.gross) - n(r.returns),
      tcsPaise: n(r.tcs),
    })),
    tds: rows.map((r) => ({
      sellerId: r.seller_id,
      shopName: r.shop_name,
      panLast4: r.pan_last4,
      exempt: r.tds_exempt,
      grossPaise: Math.max(0, n(r.gross) - n(r.returns)),
      tdsPaise: n(r.tds),
    })),
    commissionInvoices: rows
      // One monthly invoice from NEIKart per shop for its services: commission and the payment fee, each with GST.
      .filter((r) => n(r.commission) !== 0 || n(r.gst) !== 0 || n(r.fee) !== 0 || n(r.fee_gst) !== 0)
      .map((r) => ({
        sellerId: r.seller_id,
        shopName: r.shop_name,
        gstin: r.gstin,
        invoiceNo: commissionInvoiceNo(month, r.seller_id),
        orders: r.orders,
        commissionPaise: n(r.commission),
        gstPaise: n(r.gst),
        paymentFeePaise: n(r.fee),
        gstOnPaymentFeePaise: n(r.fee_gst),
        totalPaise: n(r.commission) + n(r.gst) + n(r.fee) + n(r.fee_gst),
      })),
    totals: {
      tcsPaise: rows.reduce((t, r) => t + n(r.tcs), 0),
      tdsPaise: rows.reduce((t, r) => t + n(r.tds), 0),
      commissionPaise: rows.reduce((t, r) => t + n(r.commission), 0),
      gstOnCommissionPaise: rows.reduce((t, r) => t + n(r.gst), 0),
      paymentFeePaise: rows.reduce((t, r) => t + n(r.fee), 0),
      gstOnPaymentFeePaise: rows.reduce((t, r) => t + n(r.fee_gst), 0),
    },
    ledger: {
      tcsPayablePaise: bal("tcs_payable"),
      tdsPayablePaise: bal("tds_payable"),
      gstOutputPaise: bal("gst_output"),
      paymentFeeGstPaise: bal("payment_fee_gst"),
    },
  };
}

// Overview -----------------------------------------------------------------------------------------------------------------------------

export async function overviewFigures(db: Db) {
  const today = indiaDate(new Date());
  const day = (offset: number) => new Date(Date.parse(`${today}T00:00:00Z`) - offset * 86_400_000).toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const prev = monthRange(new Date(Date.parse(`${month}-01T00:00:00Z`) - 86_400_000).toISOString().slice(0, 7));
  const [trend, prevWeek, cod, refunds, commission, recon, approvals, lastRun, openRun] = await Promise.all([
    db.execute<{ day: string; online: string; cod: string }>(sql`
      with d as (select generate_series(${day(13)}::date, ${today}::date, interval '1 day')::date as day)
      select to_char(d.day, 'YYYY-MM-DD') as day,
        (select coalesce(sum(p.amount_paise), 0) from payments p where p.captured_at is not null and (p.captured_at at time zone 'Asia/Kolkata')::date = d.day) as online,
        (select coalesce(sum(c.amount_paise), 0) from cod_collections c where (c.collected_at at time zone 'Asia/Kolkata')::date = d.day) as cod
      from d order by d.day`),
    db.execute<{ n: string }>(sql`
      select (select coalesce(sum(amount_paise), 0) from payments where captured_at is not null
          and (captured_at at time zone 'Asia/Kolkata')::date between ${day(13)}::date and ${day(7)}::date)
        + (select coalesce(sum(amount_paise), 0) from cod_collections where (collected_at at time zone 'Asia/Kolkata')::date between ${day(13)}::date and ${day(7)}::date) as n`),
    db.execute<{ n: string }>(sql`select coalesce(sum(amount_paise), 0) as n from cod_collections where deposited_at is null`),
    db.execute<{ processed: string; awaiting: number }>(sql`
      select coalesce(sum(amount_paise) filter (where status = 'processed' and updated_at > now() - interval '7 days'), 0) as processed,
        count(*) filter (where status = 'awaiting_approval')::int as awaiting from refunds`),
    db.execute<{ this_month: string | null; prev_month: string | null }>(sql`
      select
        sum(l.credit_paise - l.debit_paise) filter (where to_char(e.created_at at time zone 'Asia/Kolkata', 'YYYY-MM') = ${month}) as this_month,
        sum(l.credit_paise - l.debit_paise) filter (where (e.created_at at time zone 'Asia/Kolkata')::date between ${prev.from}::date and ${prev.to}::date) as prev_month
      from ledger_lines l join ledger_accounts a on a.id = l.account_id and a.code = 'commission_revenue' join journal_entries e on e.id = l.entry_id
      where e.created_at > now() - interval '70 days'`),
    db.execute<{ n: number }>(sql`select count(*)::int as n from reconciliation_items where status = 'open'`),
    db.execute<{ kind: string; n: number }>(sql`
      select kind, count(*)::int as n from approval_requests where status = 'pending' and expires_at > now() and kind in ('payout_run', 'ledger_adjustment') group by kind`),
    db.execute<RunDb>(sql`${RUN_SELECT} where r.status in ('completed', 'failed') order by r.created_at desc limit 1`),
    db.execute<RunDb>(sql`${RUN_SELECT} where r.status in ('draft', 'pending_approval', 'approved', 'processing') order by r.created_at desc limit 1`),
  ]);
  const points = trend.rows.map((t) => ({ date: t.day, onlinePaise: n(t.online), codPaise: n(t.cod) }));
  const sum = (from: number, to: number) => points.slice(from, to).reduce((t, p) => t + p.onlinePaise + p.codPaise, 0);
  return {
    trend: points,
    collectedTodayPaise: sum(13, 14),
    collected7dPaise: sum(7, 14),
    collectedPrev7dPaise: n(prevWeek.rows[0]?.n),
    codWithRidersPaise: n(cod.rows[0]?.n),
    refunds7dPaise: n(refunds.rows[0]?.processed),
    refundsAwaiting: refunds.rows[0]?.awaiting ?? 0,
    commissionMonthPaise: n(commission.rows[0]?.this_month),
    commissionPrevMonthPaise: n(commission.rows[0]?.prev_month),
    openReconciliation: recon.rows[0]?.n ?? 0,
    pendingApprovals: {
      payoutRuns: approvals.rows.find((a) => a.kind === "payout_run")?.n ?? 0,
      adjustments: approvals.rows.find((a) => a.kind === "ledger_adjustment")?.n ?? 0,
    },
    lastRun: lastRun.rows[0] ? toRunRow(lastRun.rows[0]) : null,
    openRun: openRun.rows[0] ? toRunRow(openRun.rows[0]) : null,
  };
}

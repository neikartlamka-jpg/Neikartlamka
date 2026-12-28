import { sql } from "drizzle-orm";
import type { OrderStatus } from "@toumun/domain";
import type { PayoutLine, PayoutRecord, SellerInvoice as Invoice } from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { notFound, os, sellerCan } from "../../orpc";
import { readPaymentFeeSetting } from "../../lib/platform-config";

const joinParts = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(", ");

/** Stores keep a short state code ("MN"); invoices print the name and the GST state number. */
const STATES: Record<string, { name: string; gst: string }> = {
  MN: { name: "Manipur", gst: "14" },
  MZ: { name: "Mizoram", gst: "15" },
  NL: { name: "Nagaland", gst: "13" },
  AS: { name: "Assam", gst: "18" },
};

/** Indian financial year (April to March) of a date, as "2026-27", using India time. */
export function financialYear(at: Date): string {
  const ist = new Date(at.getTime() + 330 * 60_000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

/** "NK2627-00001": unique per seller per financial year and within GST's 16-character limit. */
export function invoiceNumber(fy: string, seq: number): string {
  return `NK${fy.slice(2, 4)}${fy.slice(5, 7)}-${String(seq).padStart(5, "0")}`;
}

/**
 * Returns the invoice for a seller order, issuing the next number in the seller's series if it has none.
 * The advisory lock keeps two parallel requests from taking the same number.
 */
export async function ensureInvoice(tx: Tx, sellerOrderId: string, sellerId: string) {
  const existing = await tx.execute<{
    invoice_no: string;
    financial_year: string;
    issued_at: Date;
  }>(
    sql`select invoice_no, financial_year, created_at as issued_at from invoices where seller_order_id = ${sellerOrderId}`,
  );
  if (existing.rows[0]) return existing.rows[0];
  const fy = financialYear(new Date());
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`invoice:${sellerId}:${fy}`}))`);
  const again = await tx.execute<{ invoice_no: string; financial_year: string; issued_at: Date }>(
    sql`select invoice_no, financial_year, created_at as issued_at from invoices where seller_order_id = ${sellerOrderId}`,
  );
  if (again.rows[0]) return again.rows[0];
  const next = await tx.execute<{ seq: number }>(
    sql`select coalesce(max(seq), 0)::int + 1 as seq from invoices where seller_id = ${sellerId} and financial_year = ${fy}`,
  );
  const seq = next.rows[0]!.seq;
  const ins = await tx.execute<{ invoice_no: string; financial_year: string; issued_at: Date }>(sql`
    insert into invoices (seller_order_id, seller_id, financial_year, seq, invoice_no)
    values (${sellerOrderId}, ${sellerId}, ${fy}, ${seq}, ${invoiceNumber(fy, seq)})
    returning invoice_no, financial_year, created_at as issued_at`);
  return ins.rows[0]!;
}

/** Statuses after the parcel reached the customer, including a return in progress (the money is still the shop's). */
const DELIVERED_SQL = sql.raw(
  `('delivered','return_requested','return_approved','return_rejected','return_picked','return_received','refunded')`,
);

/**
 * The shop's money from the ledger, split the way the screens show it:
 * - `owedNowPaise`: what the platform holds for delivered orders and has not paid out yet. An online payment is
 *   booked when it is captured, before delivery; that part is "on the way", not owed yet.
 * - `earningsPaise`: everything earned on delivered orders, after fees, taxes and refunds, paid out or not.
 */
export async function sellerMoney(db: Db | Tx, sellerId: string): Promise<{ owedNowPaise: number; earningsPaise: number }> {
  const r = await db.execute<{ balance: string | null; earned: string; held: string }>(sql`
    with mv as (
      select so.status, l.credit_paise - l.debit_paise as amt
      from ledger_lines l
      join ledger_accounts a on a.id = l.account_id and a.code = ${`seller_payable:${sellerId}`}
      join journal_entries e on e.id = l.entry_id
      left join refunds rf on e.ref_type = 'refund' and rf.id = e.ref_id
      join seller_orders so on so.id = case when e.ref_type = 'seller_order' then e.ref_id else rf.seller_order_id end
    )
    select
      (select balance_paise from ledger_accounts where code = ${`seller_payable:${sellerId}`}) as balance,
      coalesce(sum(amt) filter (where status in ${DELIVERED_SQL}), 0) as earned,
      coalesce(sum(amt) filter (where status not in ${DELIVERED_SQL}), 0) as held
    from mv`);
  const row = r.rows[0];
  const balance = Number(row?.balance ?? 0);
  const held = Math.max(0, Number(row?.held ?? 0));
  return {
    owedNowPaise: Math.max(0, balance - held),
    earningsPaise: Math.max(0, Number(row?.earned ?? 0)),
  };
}

const ACTIVE = new Set<string>([
  "confirmed",
  "accepted",
  "packed",
  "ready_for_pickup",
  "out_for_delivery",
  "delivery_failed",
]);

/** Per-order earnings lines, newest first: the last 200, or every order placed in `range` (India dates, inclusive). */
export async function payoutLines(
  db: Db,
  sellerId: string,
  storeId: string,
  range: { from: string; to: string } | null,
): Promise<PayoutLine[]> {
  const r = await db.execute<{
    sub_order_no: string;
    status: OrderStatus;
    created_at: Date;
    subtotal_paise: string;
    commission_paise: string;
    taxes: string;
    fee: string;
    payment_fee_bps: number;
    payable_paise: string;
    payout_id: string | null;
    funded: string;
    refunded: string;
    clawback: string;
  }>(sql`
      select so.sub_order_no, so.status, so.created_at, so.subtotal_paise, so.commission_paise,
        (so.gst_on_commission_paise + so.tcs_paise + so.tds_paise) as taxes,
        (so.payment_fee_paise + so.gst_on_payment_fee_paise) as fee,
        case when so.payment_fee_paise > 0 then so.payment_fee_bps else 0 end as payment_fee_bps, so.payable_paise, so.payout_id,
        (case when o.coupon_funded_by = 'seller' then so.discount_paise else 0 end
          + (select coalesce(sum(oi.unit_price_paise * oi.qty - oi.line_total_paise), 0) from order_items oi where oi.seller_order_id = so.id)) as funded,
        (select coalesce(sum(rf.amount_paise), 0) from refunds rf where rf.seller_order_id = so.id and rf.status in ('pending','processed')) as refunded,
        (select coalesce(sum(l.debit_paise - l.credit_paise), 0) from refunds rf
          join journal_entries e on e.ref_type = 'refund' and e.ref_id = rf.id
          join ledger_lines l on l.entry_id = e.id
          join ledger_accounts a on a.id = l.account_id and a.code = ${`seller_payable:${sellerId}`}
          where rf.seller_order_id = so.id) as clawback
      from seller_orders so join orders o on o.id = so.order_id
      where so.store_id = ${storeId} and so.status not in ('payment_pending','cancelled','rejected')
        ${range ? sql`and (so.created_at at time zone 'Asia/Kolkata')::date between ${range.from}::date and ${range.to}::date` : sql``}
      order by so.created_at desc limit ${range ? 5000 : 200}`);
  return r.rows.map((l) => ({
    subOrderNo: l.sub_order_no,
    status: l.status,
    date: new Date(l.created_at).toISOString(),
    grossPaise: Number(l.subtotal_paise),
    commissionPaise: Number(l.commission_paise),
    taxesPaise: Number(l.taxes),
    paymentFeePaise: Number(l.fee),
    paymentFeeBps: Number(l.payment_fee_bps),
    payablePaise: Number(l.payable_paise),
    settled: Boolean(l.payout_id),
    discountFundedPaise: Number(l.funded),
    refundedPaise: Number(l.refunded),
    refundAdjustmentPaise: Math.max(0, Number(l.clawback)),
  }));
}

const payouts = os.seller.payouts.use(sellerCan("payouts")).handler(async ({ context }) => {
  const { db, sellerId, storeId } = context;
  const [money, lines, history, acct, fee] = await Promise.all([
    sellerMoney(db, sellerId),
    payoutLines(db, sellerId, storeId, null),
    db.execute<{
      id: string;
      period_start: Date;
      period_end: Date;
      gross_paise: string;
      commission_paise: string;
      taxes: string;
      payment_fee_paise: string;
      adjustments_paise: string;
      net_paise: string;
      status: PayoutRecord["status"];
      utr: string | null;
      paid_at: Date | null;
    }>(sql`
      select id, period_start, period_end, gross_paise, commission_paise,
        (gst_on_commission_paise + tcs_paise + tds_paise) as taxes, payment_fee_paise, adjustments_paise, net_paise, status, utr, paid_at
      from payouts where seller_id = ${sellerId} order by period_end desc, created_at desc limit 100`),
    db.execute<{
      name: string;
      legal_name: string;
      gstin: string | null;
      pan_last4: string | null;
      line1: string;
      locality: string;
      city: string;
      pincode: string;
    }>(sql`
      select st.name, se.legal_name, se.gstin, se.pan_last4, st.line1, st.locality, st.city, st.pincode
      from stores st join sellers se on se.id = st.seller_id where st.id = ${storeId}`),
    readPaymentFeeSetting(db),
  ]);
  const a = acct.rows[0];
  return {
    balancePaise: money.owedNowPaise,
    upcomingPaise: lines
      .filter((l) => ACTIVE.has(l.status))
      .reduce((n, l) => n + l.payablePaise, 0),
    lines,
    history: history.rows.map((h) => ({
      id: h.id,
      periodStart: new Date(h.period_start).toISOString(),
      periodEnd: new Date(h.period_end).toISOString(),
      grossPaise: Number(h.gross_paise),
      commissionPaise: Number(h.commission_paise),
      taxesPaise: Number(h.taxes),
      paymentFeePaise: Number(h.payment_fee_paise),
      adjustmentsPaise: Number(h.adjustments_paise),
      netPaise: Number(h.net_paise),
      status: h.status,
      utr: h.utr,
      paidAt: h.paid_at ? new Date(h.paid_at).toISOString() : null,
    })),
    paymentFee: { shopPays: fee.policy === "seller" && fee.bps > 0, bps: fee.bps },
    account: {
      shopName: a?.name ?? "",
      legalName: a?.legal_name ?? "",
      gstin: a?.gstin ?? null,
      panLast4: a?.pan_last4 ?? null,
      address: a ? joinParts(a.line1, a.locality, a.city, a.pincode) : "",
    },
  };
});

type InvoiceItemDb = {
  title: string;
  variant_label: string | null;
  sku: string;
  hsn_code: string | null;
  second_hand: boolean;
  condition: "like_new" | "good" | "fair" | "for_parts" | null;
  qty: number;
  unit_price_paise: number;
  discount_paise: number;
  line_total_paise: number;
  tax_paise: number;
  gst_rate_bps: number;
};

/**
 * Tax invoice (or bill of supply) a shop issues for one of its orders, numbered on first view. Null when the order
 * doesn't exist or has no invoice (unpaid, cancelled, rejected). Callers check who may see it: `owner` says whose it is.
 */
export async function loadInvoice(tx: Tx, sellerOrderId: string) {
  const r = await tx.execute<{
    seller_id: string;
    store_id: string;
    customer_id: string | null;
    id: string;
    order_no: string;
    sub_order_no: string;
    placed_at: Date;
    payment_method: "online" | "cod";
    address: Record<string, string | null>;
    store_name: string;
    legal_name: string;
    gstin: string | null;
    line1: string;
    locality: string;
    city: string;
    pincode: string;
    state_code: string;
    items: InvoiceItemDb[] | null;
  }>(sql`
      select so.id, so.seller_id, so.store_id, o.user_id as customer_id, o.order_no, so.sub_order_no, o.placed_at, o.payment_method, o.address, st.name as store_name, se.legal_name, se.gstin,
        st.line1, st.locality, st.city, st.pincode, st.state_code,
        (select json_agg(json_build_object('title', oi.title_snapshot, 'variant_label', oi.variant_label, 'sku', oi.sku, 'hsn_code', oi.hsn_code,
          'second_hand', p.condition is not null, 'condition', p.condition, 'qty', oi.qty, 'unit_price_paise', oi.unit_price_paise, 'discount_paise', oi.discount_paise,
          'line_total_paise', oi.line_total_paise, 'tax_paise', oi.tax_paise, 'gst_rate_bps', oi.gst_rate_bps) order by oi.title_snapshot)
          from order_items oi join products p on p.id = oi.product_id where oi.seller_order_id = so.id) as items
      from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id join sellers se on se.id = so.seller_id
      where so.id = ${sellerOrderId} and so.status not in ('payment_pending','cancelled','rejected')`);
  const x = r.rows[0];
  if (!x) return null;
  const inv = await ensureInvoice(tx, x.id, x.seller_id);
  const registered = Boolean(x.gstin);
  const items = (x.items ?? []).map((i) => {
    const total = Number(i.line_total_paise) - Number(i.discount_paise);
    const gst = registered ? Number(i.tax_paise) : 0;
    const cgst = Math.floor(gst / 2);
    return {
      title: i.title,
      variantLabel: i.variant_label,
      sku: i.sku,
      hsnCode: i.hsn_code,
      secondHand: Boolean(i.second_hand),
      condition: i.condition ?? null,
      qty: i.qty,
      unitPricePaise: Number(i.unit_price_paise),
      // Seller offer (unit price × qty − line total) plus the coupon share.
      discountPaise:
        Number(i.unit_price_paise) * i.qty - Number(i.line_total_paise) + Number(i.discount_paise),
      taxablePaise: total - gst,
      gstRateBps: registered ? i.gst_rate_bps : 0,
      cgstPaise: cgst,
      sgstPaise: gst - cgst,
      totalPaise: total,
    };
  });
  const sum = (k: "taxablePaise" | "cgstPaise" | "sgstPaise" | "totalPaise") =>
    items.reduce((n, i) => n + i[k], 0);
  const a = x.address;
  const state = STATES[x.state_code] ?? STATES.MN!;
  const invoice: Invoice = {
    invoiceNo: inv.invoice_no,
    financialYear: inv.financial_year,
    issuedAt: new Date(inv.issued_at).toISOString(),
    kind: registered ? ("tax_invoice" as const) : ("bill_of_supply" as const),
    orderNo: x.order_no,
    subOrderNo: x.sub_order_no,
    placedAt: new Date(x.placed_at).toISOString(),
    paymentMethod: x.payment_method,
    seller: {
      shopName: x.store_name,
      legalName: x.legal_name,
      address: joinParts(x.line1, x.locality, x.city, x.pincode),
      gstin: x.gstin,
      stateCode: state.gst,
      stateName: state.name,
    },
    buyer: {
      name: a.name ?? "",
      address: joinParts(a.line1, a.line2, a.locality, a.city, a.pincode),
      phone: a.phone ?? "",
    },
    // Every NEIKart delivery is local, so the place of supply is the shop's own state.
    placeOfSupply: `${state.name} (${state.gst})`,
    items,
    taxablePaise: sum("taxablePaise"),
    cgstPaise: sum("cgstPaise"),
    sgstPaise: sum("sgstPaise"),
    totalPaise: sum("totalPaise"),
  };
  return {
    invoice,
    owner: { sellerId: x.seller_id, storeId: x.store_id, customerId: x.customer_id },
  };
}

const invoice = os.seller.invoice.use(sellerCan("orders")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const found = await loadInvoice(tx, input.id);
    if (!found || found.owner.storeId !== context.storeId) throw notFound("Order");
    return found.invoice;
  }),
);

export const earningsRouter = { payouts, invoice };

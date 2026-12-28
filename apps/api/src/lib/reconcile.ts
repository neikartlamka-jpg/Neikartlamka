import { sql, type SQL } from "drizzle-orm";
import type { Db } from "../db";
import { cashfreeEnabled, getCashfreeOrderPayments, toPaise } from "./cashfree";

/**
 * Reconciliation with Cashfree (phase2plan.md 4.8): compares what Cashfree says happened (payments, refunds,
 * settlements) with our records and lists every difference in reconciliation_items, for finance to resolve with
 * a note. The hourly job (worker) and "Check now" both call runReconciliation().
 *
 * Without API keys it works from the webhook payloads we stored (payment_webhook_events), which are exactly what
 * Cashfree would report: "recorded" mode. With keys it also asks Cashfree for every recent online order ("live").
 *
 * The comparison itself (compareWithProvider) is pure, so it is tested with recorded payloads, including the same
 * event delivered twice and events arriving out of order: every decision is made on the latest state per payment
 * or refund (by Cashfree's event time), never on the order the webhooks happened to arrive in.
 *
 * Cashfree's own charges (settlement service charge + tax) are NEIKart's cost and are only compared here. The payment
 * fee shops pay on online orders (docs/adr/017-payment-fee.md) is separate platform revenue booked on each order
 * (payment_fee_revenue); it never changes what Cashfree should have received or settled, so it plays no part in these
 * comparisons. Any Cashfree charge NEIKart doesn't get back (for example on a refunded payment) stays NEIKart's.
 */

export type ReconSource = "cashfree_pg" | "cashfree_payouts" | "cod" | "settlement";
export type ReconKind =
  | "missing_in_system"
  | "missing_at_provider"
  | "amount_mismatch"
  | "status_mismatch"
  | "refund_without_record"
  | "settlement_mismatch"
  | "duplicate"
  | "cod_difference";

/** One fact from Cashfree, normalised from a webhook payload or an API answer. */
export type ProviderEvent =
  | {
      type: "payment";
      eventId: string;
      at: string;
      orderId: string;
      paymentId: string;
      amountPaise: number;
      status: string;
    }
  | {
      type: "refund";
      eventId: string;
      at: string;
      orderId: string;
      refundId: string;
      cfRefundId: string;
      amountPaise: number;
      status: string;
    }
  | {
      type: "settlement";
      eventId: string;
      at: string;
      settlementId: string;
      paymentAmountPaise: number;
      chargesPaise: number;
      settledPaise: number;
      utr: string | null;
    };

export interface OurPayment {
  id: string;
  orderId: string;
  orderNo: string;
  providerOrderId: string;
  providerPaymentId: string | null;
  amountPaise: number;
  status: string;
  capturedAt: string | null;
}

export interface OurRefund {
  id: string;
  providerRefundId: string | null;
  orderId: string;
  amountPaise: number;
  status: string;
}

export interface Difference {
  source: ReconSource;
  kind: ReconKind;
  providerRef: string;
  paymentId?: string | null;
  refundId?: string | null;
  orderId?: string | null;
  expectedPaise?: number | null;
  actualPaise?: number | null;
  summary: string;
}

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0 })}`;

/** A Cashfree webhook payload (any version we receive) → events. Unknown shapes give nothing. */
export function eventsFromWebhook(payload: unknown, fallbackId: string): ProviderEvent[] {
  if (!payload || typeof payload !== "object") return [];
  const e = payload as {
    type?: string;
    event_time?: string;
    data?: {
      order?: { order_id?: string };
      payment?: { cf_payment_id?: string | number; payment_status?: string; payment_amount?: number; payment_time?: string };
      refund?: {
        cf_refund_id?: string | number;
        refund_id?: string;
        order_id?: string;
        refund_amount?: number;
        refund_status?: string;
        processed_at?: string;
      };
      settlement?: {
        cf_settlement_id?: string | number;
        payment_amount?: number;
        service_charge?: number;
        service_tax?: number;
        amount_settled?: number;
        settlement_amount?: number;
        settlement_utr?: string;
        utr?: string;
      };
    };
  };
  const at = e.event_time ?? e.data?.payment?.payment_time ?? new Date(0).toISOString();
  const d = e.data ?? {};
  const out: ProviderEvent[] = [];
  if (d.payment?.cf_payment_id !== undefined && d.order?.order_id && typeof d.payment.payment_amount === "number")
    out.push({
      type: "payment",
      eventId: fallbackId,
      at,
      orderId: d.order.order_id,
      paymentId: String(d.payment.cf_payment_id),
      amountPaise: toPaise(d.payment.payment_amount),
      status: (d.payment.payment_status ?? "").toUpperCase(),
    });
  if (d.refund?.cf_refund_id !== undefined && typeof d.refund.refund_amount === "number")
    out.push({
      type: "refund",
      eventId: fallbackId,
      at,
      orderId: d.refund.order_id ?? d.order?.order_id ?? "",
      refundId: d.refund.refund_id ?? "",
      cfRefundId: String(d.refund.cf_refund_id),
      amountPaise: toPaise(d.refund.refund_amount),
      status: (d.refund.refund_status ?? "").toUpperCase(),
    });
  const s = d.settlement;
  if (s?.cf_settlement_id !== undefined && typeof s.payment_amount === "number")
    out.push({
      type: "settlement",
      eventId: fallbackId,
      at,
      settlementId: String(s.cf_settlement_id),
      paymentAmountPaise: toPaise(s.payment_amount),
      chargesPaise: toPaise(s.service_charge ?? 0) + toPaise(s.service_tax ?? 0),
      settledPaise: toPaise(s.amount_settled ?? s.settlement_amount ?? 0),
      utr: s.settlement_utr ?? s.utr ?? null,
    });
  return out;
}

/** Latest event per key by Cashfree's event time (ties: the later one in the list). Duplicates collapse. */
function latestBy<T extends { at: string; eventId: string }>(events: T[], key: (e: T) => string): Map<string, T> {
  const seen = new Set<string>();
  const out = new Map<string, T>();
  for (const e of events) {
    const k = key(e);
    const dedupe = `${k}|${e.eventId}|${e.at}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const prev = out.get(k);
    if (!prev || Date.parse(e.at) >= Date.parse(prev.at)) out.set(k, e);
  }
  return out;
}

const OK_REFUND = new Set(["SUCCESS"]);
const DEAD_REFUND = new Set(["CANCELLED", "REJECTED"]);

/**
 * Pure: every difference between Cashfree's view and ours. `live` says the provider list is complete for the
 * recent orders we asked about, so a captured payment Cashfree doesn't know is reported as missing at Cashfree;
 * from stored webhooks alone that can't be told apart from a webhook that never came, so it is not reported.
 */
export function compareWithProvider(input: {
  events: ProviderEvent[];
  payments: OurPayment[];
  refunds: OurRefund[];
  live: boolean;
  /** Provider order ids that were looked up live (only those can be "missing at provider"). */
  checkedOrderIds?: Set<string>;
}): Difference[] {
  const out: Difference[] = [];
  const pays = latestBy(
    input.events.filter((e): e is Extract<ProviderEvent, { type: "payment" }> => e.type === "payment"),
    (e) => e.paymentId,
  );
  const refunds = latestBy(
    input.events.filter((e): e is Extract<ProviderEvent, { type: "refund" }> => e.type === "refund"),
    (e) => e.cfRefundId,
  );
  const settlements = latestBy(
    input.events.filter((e): e is Extract<ProviderEvent, { type: "settlement" }> => e.type === "settlement"),
    (e) => e.settlementId,
  );

  const ourByProviderOrder = new Map(input.payments.map((p) => [p.providerOrderId, p]));
  const successByOrder = new Map<string, Extract<ProviderEvent, { type: "payment" }>[]>();
  for (const p of pays.values()) {
    if (p.status !== "SUCCESS") continue;
    const list = successByOrder.get(p.orderId) ?? [];
    list.push(p);
    successByOrder.set(p.orderId, list);
  }

  for (const [orderId, list] of successByOrder) {
    const ours = ourByProviderOrder.get(orderId);
    const paidTotal = list.reduce((n, p) => n + p.amountPaise, 0);
    if (list.length > 1)
      out.push({
        source: "cashfree_pg",
        kind: "duplicate",
        providerRef: orderId,
        paymentId: ours?.id ?? null,
        orderId: ours?.orderId ?? null,
        expectedPaise: ours?.amountPaise ?? null,
        actualPaise: paidTotal,
        summary: `The customer paid ${list.length} times for one order (${rupees(paidTotal)} in all). Refund the extra payment.`,
      });
    const p = list[0]!;
    if (!ours || (ours.status !== "captured" && ours.status !== "refunded" && ours.status !== "partially_refunded")) {
      out.push({
        source: "cashfree_pg",
        kind: "missing_in_system",
        providerRef: p.paymentId,
        paymentId: ours?.id ?? null,
        orderId: ours?.orderId ?? null,
        expectedPaise: null,
        actualPaise: p.amountPaise,
        summary: ours
          ? `Paid at Cashfree (${rupees(p.amountPaise)}) but the order is still marked ${ours.status.replaceAll("_", " ")} here.`
          : `Paid at Cashfree (${rupees(p.amountPaise)}) for an order we have no record of.`,
      });
    } else if (list.length === 1 && p.amountPaise !== ours.amountPaise) {
      out.push({
        source: "cashfree_pg",
        kind: "amount_mismatch",
        providerRef: p.paymentId,
        paymentId: ours.id,
        orderId: ours.orderId,
        expectedPaise: ours.amountPaise,
        actualPaise: p.amountPaise,
        summary: `Cashfree received ${rupees(p.amountPaise)}; the order total is ${rupees(ours.amountPaise)}.`,
      });
    }
  }

  // Captured here, but Cashfree's latest word on that payment is a failure (or, live, Cashfree has no success).
  for (const ours of input.payments) {
    if (ours.status !== "captured") continue;
    if (successByOrder.has(ours.providerOrderId)) continue;
    const theirs = ours.providerPaymentId ? pays.get(ours.providerPaymentId) : undefined;
    if (theirs && theirs.status !== "SUCCESS")
      out.push({
        source: "cashfree_pg",
        kind: "status_mismatch",
        providerRef: theirs.paymentId,
        paymentId: ours.id,
        orderId: ours.orderId,
        expectedPaise: ours.amountPaise,
        actualPaise: 0,
        summary: `Marked paid here, but Cashfree says the payment ${theirs.status.toLowerCase().replaceAll("_", " ")}.`,
      });
    else if (!theirs && input.live && input.checkedOrderIds?.has(ours.providerOrderId))
      out.push({
        source: "cashfree_pg",
        kind: "missing_at_provider",
        providerRef: ours.providerOrderId,
        paymentId: ours.id,
        orderId: ours.orderId,
        expectedPaise: ours.amountPaise,
        actualPaise: 0,
        summary: `Marked paid here (${rupees(ours.amountPaise)}), but Cashfree has no successful payment for it.`,
      });
  }

  const ourRefundByProviderId = new Map(input.refunds.filter((r) => r.providerRefundId).map((r) => [r.providerRefundId!, r]));
  const ourRefundById = new Map(input.refunds.map((r) => [r.id.replaceAll("-", ""), r]));
  for (const r of refunds.values()) {
    const ours = ourRefundByProviderId.get(r.cfRefundId) ?? ourRefundByProviderId.get(r.refundId) ?? ourRefundById.get(r.refundId.replace(/^rf_?/i, ""));
    if (!ours) {
      if (OK_REFUND.has(r.status))
        out.push({
          source: "cashfree_pg",
          kind: "refund_without_record",
          providerRef: r.cfRefundId,
          orderId: ourByProviderOrder.get(r.orderId)?.orderId ?? null,
          paymentId: ourByProviderOrder.get(r.orderId)?.id ?? null,
          expectedPaise: null,
          actualPaise: r.amountPaise,
          summary: `Cashfree refunded ${rupees(r.amountPaise)} that we have no refund record for.`,
        });
      continue;
    }
    if (OK_REFUND.has(r.status) && r.amountPaise !== ours.amountPaise)
      out.push({
        source: "cashfree_pg",
        kind: "amount_mismatch",
        providerRef: r.cfRefundId,
        refundId: ours.id,
        orderId: ours.orderId,
        expectedPaise: ours.amountPaise,
        actualPaise: r.amountPaise,
        summary: `Cashfree refunded ${rupees(r.amountPaise)}; our refund is ${rupees(ours.amountPaise)}.`,
      });
    else if (DEAD_REFUND.has(r.status) && ours.status === "processed")
      out.push({
        source: "cashfree_pg",
        kind: "status_mismatch",
        providerRef: r.cfRefundId,
        refundId: ours.id,
        orderId: ours.orderId,
        expectedPaise: ours.amountPaise,
        actualPaise: 0,
        summary: `Our refund is marked sent, but Cashfree says it was ${r.status.toLowerCase()}. The customer hasn't got the money.`,
      });
  }

  for (const s of settlements.values()) {
    const expected = s.paymentAmountPaise - s.chargesPaise;
    if (expected !== s.settledPaise)
      out.push({
        source: "settlement",
        kind: "settlement_mismatch",
        providerRef: s.settlementId,
        expectedPaise: expected,
        actualPaise: s.settledPaise,
        summary: `Settlement ${s.utr ?? s.settlementId}: expected ${rupees(expected)} after charges, the bank got ${rupees(s.settledPaise)}.`,
      });
  }
  return out;
}

export const RECON_SETTING_KEY = "reconciliation_last_run";

/** How far back the job looks. Older differences stay listed until resolved. */
const LOOKBACK_DAYS = 14;

/**
 * Runs the comparison and stores the result: new differences are added, ones seen again are touched, open ones
 * that no longer show up are closed as "matched on a later check". Staff decisions (resolved / ignored) are kept.
 */
export async function runReconciliation(db: Db): Promise<{ found: number; cleared: number; checked: number }> {
  const [paymentsR, refundsR, hooksR] = await Promise.all([
    db.execute<{
      id: string;
      order_id: string;
      order_no: string;
      provider_order_id: string;
      provider_payment_id: string | null;
      amount_paise: string;
      status: string;
      captured_at: Date | null;
    }>(sql`
      select p.id, p.order_id, o.order_no, p.provider_order_id, p.provider_payment_id, p.amount_paise, p.status, p.captured_at
      from payments p join orders o on o.id = p.order_id
      where p.provider = 'cashfree' and p.created_at > now() - make_interval(days => ${LOOKBACK_DAYS})`),
    db.execute<{ id: string; provider_refund_id: string | null; order_id: string; amount_paise: string; status: string }>(sql`
      select rf.id, rf.provider_refund_id, so.order_id, rf.amount_paise, rf.status
      from refunds rf join seller_orders so on so.id = rf.seller_order_id
      where rf.created_at > now() - make_interval(days => ${LOOKBACK_DAYS * 2})`),
    db.execute<{ provider_event_id: string; payload: unknown }>(sql`
      select provider_event_id, payload from payment_webhook_events
      where provider = 'cashfree' and signature_ok and created_at > now() - make_interval(days => ${LOOKBACK_DAYS})
      order by created_at`),
  ]);
  const payments: OurPayment[] = paymentsR.rows.map((p) => ({
    id: p.id,
    orderId: p.order_id,
    orderNo: p.order_no,
    providerOrderId: p.provider_order_id,
    providerPaymentId: p.provider_payment_id,
    amountPaise: Number(p.amount_paise),
    status: p.status,
    capturedAt: p.captured_at ? new Date(p.captured_at).toISOString() : null,
  }));
  const refunds: OurRefund[] = refundsR.rows.map((r) => ({
    id: r.id,
    providerRefundId: r.provider_refund_id,
    orderId: r.order_id,
    amountPaise: Number(r.amount_paise),
    status: r.status,
  }));
  const events = hooksR.rows.flatMap((h) => eventsFromWebhook(h.payload, h.provider_event_id));

  // Live: ask Cashfree about recent online orders (a few at a time; a failure only skips that order).
  const checked = new Set<string>();
  if (cashfreeEnabled) {
    const recent = payments.filter((p) => p.capturedAt && Date.now() - Date.parse(p.capturedAt) < 48 * 3_600_000).slice(0, 200);
    for (const p of recent) {
      try {
        const list = await getCashfreeOrderPayments(p.providerOrderId);
        checked.add(p.providerOrderId);
        for (const x of list)
          events.push({
            type: "payment",
            eventId: `live:${x.cf_payment_id}`,
            at: new Date().toISOString(),
            orderId: x.order_id,
            paymentId: String(x.cf_payment_id),
            amountPaise: toPaise(x.payment_amount),
            status: x.payment_status,
          });
      } catch (e) {
        console.warn("reconciliation: Cashfree lookup failed", e instanceof Error ? e.message : "unknown");
      }
    }
  }

  const diffs = compareWithProvider({ events, payments, refunds, live: cashfreeEnabled, checkedOrderIds: checked });
  // Only items this check could still see are closed when missing; older ones stay open for staff.
  const result = await storeDifferences(db, diffs, ["cashfree_pg", "settlement"], sql`(
    case
      when ri.payment_id is not null then exists (select 1 from payments p where p.id = ri.payment_id and p.created_at > now() - make_interval(days => ${LOOKBACK_DAYS}))
      when ri.refund_id is not null then exists (select 1 from refunds rf where rf.id = ri.refund_id and rf.created_at > now() - make_interval(days => ${LOOKBACK_DAYS * 2}))
      when ri.order_id is not null then exists (select 1 from orders o where o.id = ri.order_id and o.created_at > now() - make_interval(days => ${LOOKBACK_DAYS}))
      else ri.detected_at > now() - make_interval(days => ${LOOKBACK_DAYS})
    end)`);
  await db.execute(sql`
    insert into settings (key, value) values (${RECON_SETTING_KEY}, ${JSON.stringify({
      at: new Date().toISOString(),
      found: result.found,
      checked: payments.length,
      mode: cashfreeEnabled ? "live" : "recorded",
    })}::jsonb)
    on conflict (key) do update set value = excluded.value`);
  return { ...result, checked: payments.length };
}

/**
 * Upserts differences; closes open ones from `sources` that weren't found this time. `checked` (on alias `ri`)
 * limits the closing to items inside what this check looked at: one that merely fell out of the look-back window
 * was not "matched", so it stays open.
 */
export async function storeDifferences(db: Db, diffs: Difference[], sources: ReconSource[], checked: SQL = sql`true`) {
  let found = 0;
  const seen: string[] = [];
  for (const d of diffs) {
    const r = await db.execute<{ inserted: boolean }>(sql`
      insert into reconciliation_items (source, kind, provider_ref, payment_id, refund_id, order_id, expected_paise, actual_paise, details)
      values (${d.source}, ${d.kind}, ${d.providerRef}, ${d.paymentId ?? null}, ${d.refundId ?? null}, ${d.orderId ?? null},
        ${d.expectedPaise ?? null}, ${d.actualPaise ?? null}, ${JSON.stringify({ summary: d.summary })}::jsonb)
      on conflict (source, kind, provider_ref) do update set
        last_seen_at = now(), expected_paise = excluded.expected_paise, actual_paise = excluded.actual_paise, details = excluded.details,
        -- Closed automatically earlier and back again: open it. A staff decision stays.
        status = case when reconciliation_items.status = 'resolved' and reconciliation_items.resolved_by is null then 'open' else reconciliation_items.status end,
        resolved_at = case when reconciliation_items.status = 'resolved' and reconciliation_items.resolved_by is null then null else reconciliation_items.resolved_at end,
        resolution_note = case when reconciliation_items.status = 'resolved' and reconciliation_items.resolved_by is null then null else reconciliation_items.resolution_note end
      returning (xmax = 0) as inserted`);
    if (r.rows[0]?.inserted) found++;
    seen.push(`${d.source}|${d.kind}|${d.providerRef}`);
  }
  const cleared = await db.execute(sql`
    update reconciliation_items ri set status = 'resolved', resolved_at = now(), resolution_note = 'Matched on a later check.'
    where ri.status = 'open' and ri.source in (select jsonb_array_elements_text(${JSON.stringify(sources)}::jsonb))
      and (ri.source || '|' || ri.kind || '|' || ri.provider_ref) not in (select jsonb_array_elements_text(${JSON.stringify(seen)}::jsonb))
      and ${checked}
    returning ri.id`);
  return { found, cleared: cleared.rows.length };
}

/** Worker (every minute): runs the comparison when the last run is an hour old. */
export async function reconcileHourly(db: Db): Promise<{ found: number; cleared: number; checked: number } | null> {
  const r = await db.execute<{ value: { at?: string } }>(sql`select value from settings where key = ${RECON_SETTING_KEY}`);
  const at = r.rows[0]?.value?.at;
  if (at && Date.now() - Date.parse(at) < 60 * 60_000) return null;
  return runReconciliation(db);
}

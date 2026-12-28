/**
 * Cashfree answers that must be asked before money is written off (security review, December 2026): a refund call
 * that times out, and a payout marked failed or released by staff. Cashfree is replaced by a fake here.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  createCashfreeRefund: vi.fn(),
  getCashfreeRefund: vi.fn(),
  getTransfer: vi.fn(),
}));

vi.mock("../src/lib/cashfree", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    // Refunds go through Cashfree in this file (checkout itself is not used with Cashfree here).
    cashfreeEnabled: true,
    createCashfreeRefund: fake.createCashfreeRefund,
    getCashfreeRefund: fake.getCashfreeRefund,
    getTransfer: fake.getTransfer,
  };
});

import { CashfreeError } from "../src/lib/cashfree";
import { db } from "../src/db";
import { sendPendingRefunds } from "../src/jobs";
import { expectError, newCustomer, newPhone, ok, place, q, rpc, shop, signIn } from "./helpers";

/** A fake call that fails the way fetch or Cashfree would (a fresh rejection per call). */
const rejectWith = (e: Error) => async () => {
  throw e;
};

async function staff(role: string) {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1 where phone_number = $2 returning id`, [role, phone]);
  return { token, id: u!.id };
}

/** A pending refund against a Cashfree payment (a cash order stands in for the seller order; only the payment matters here). */
async function pendingCashfreeRefund() {
  const s = await shop(103);
  const v = s.variants.find((x) => x.available >= 2)!;
  const c = await newCustomer();
  const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
  const so = o.sellerOrderIds[0]!;
  const [p] = await q<{ id: string }>(
    `insert into payments (order_id, provider, provider_order_id, amount_paise, status) values ($1, 'cashfree', $2, 50000, 'captured') returning id`,
    [o.orderId, `cf_order_${Date.now()}`],
  );
  const [rf] = await q<{ id: string }>(
    `insert into refunds (payment_id, seller_order_id, amount_paise, reason, status) values ($1, $2, 10000, 'Test refund', 'pending') returning id`,
    [p!.id, so],
  );
  return rf!.id;
}
/**
 * Cashfree fakes that answer only for this test's refund. Other files may leave Cashfree refunds pending (they can't
 * be sent without keys); for those Cashfree "can't be reached", so they stay pending and never share the fake's ids.
 */
const unreachable = () => Promise.reject(new TypeError("fetch failed"));
const createFor = (id: string, impl: () => Promise<unknown>) => (_orderRef: string, args: { idempotencyKey: string }) =>
  args.idempotencyKey === id ? impl() : unreachable();
const getFor = (id: string, impl: () => Promise<unknown>) => (_orderRef: string, refundId: string) =>
  refundId === id.replaceAll("-", "") ? impl() : unreachable();
const refundStatus = async (id: string) =>
  (await q<{ status: string; provider_refund_id: string | null }>(`select status, provider_refund_id from refunds where id = $1`, [id]))[0]!;

describe("refund job: a failed call is checked with Cashfree before the refund is called failed", () => {
  beforeEach(() => {
    fake.createCashfreeRefund.mockReset();
    fake.getCashfreeRefund.mockReset();
  });

  it("timed out but Cashfree has it → processed, never failed (so nobody raises a second refund)", async () => {
    const id = await pendingCashfreeRefund();
    fake.createCashfreeRefund.mockImplementation(createFor(id, rejectWith(new DOMException("The operation was aborted due to timeout", "TimeoutError"))));
    fake.getCashfreeRefund.mockImplementation(getFor(id, async () => ({ cf_refund_id: 98765, refund_id: id.replaceAll("-", ""), refund_status: "PENDING" })));
    await sendPendingRefunds(db);
    expect(await refundStatus(id)).toEqual({ status: "processed", provider_refund_id: "98765" });
  });

  it("timed out and Cashfree can't be asked (or doesn't know it yet) → stays pending, sent again under the same id", async () => {
    const id = await pendingCashfreeRefund();
    fake.createCashfreeRefund.mockImplementation(createFor(id, rejectWith(new TypeError("fetch failed"))));
    fake.getCashfreeRefund.mockImplementation(getFor(id, rejectWith(new TypeError("fetch failed"))));
    await sendPendingRefunds(db);
    expect((await refundStatus(id)).status).toBe("pending");
    fake.getCashfreeRefund.mockImplementation(getFor(id, rejectWith(new CashfreeError("not found", 404))));
    await sendPendingRefunds(db);
    expect((await refundStatus(id)).status).toBe("pending");
    // Next time it goes through, with the same refund id and idempotency key.
    fake.createCashfreeRefund.mockImplementation(createFor(id, async () => ({ cf_refund_id: 555, refund_id: id.replaceAll("-", ""), refund_status: "SUCCESS" })));
    await sendPendingRefunds(db);
    expect((await refundStatus(id)).status).toBe("processed");
    const calls = fake.createCashfreeRefund.mock.calls.filter((c) => (c[1] as { idempotencyKey: string }).idempotencyKey === id);
    expect(calls.length).toBe(3);
    expect(new Set(calls.map((c) => (c[1] as { refundId: string }).refundId)).size).toBe(1);
  });

  it("Cashfree refused it and has no such refund → failed", async () => {
    const id = await pendingCashfreeRefund();
    fake.createCashfreeRefund.mockImplementation(createFor(id, rejectWith(new CashfreeError("refund amount too high", 400, "refund_amount_invalid"))));
    fake.getCashfreeRefund.mockImplementation(getFor(id, rejectWith(new CashfreeError("not found", 404))));
    await sendPendingRefunds(db);
    expect((await refundStatus(id)).status).toBe("failed");
  });
});

describe("a Cashfree payout is failed or released only when Cashfree says it failed", () => {
  let finance: Awaited<ReturnType<typeof staff>>;
  beforeAll(async () => {
    finance = await staff("finance");
  });
  beforeEach(() => {
    fake.getTransfer.mockReset();
  });
  // Leave no open run behind (one open run at a time; the worker would also keep checking it).
  afterAll(() => q(`update payout_runs set status = 'cancelled' where run_no like 'PR-SEC-%' and status in ('processing', 'failed')`));

  /** A Cashfree payout being sent (or already failed), in a run of its own. */
  async function cashfreePayout(status: "processing" | "failed") {
    const s = await shop(102);
    const [run] = await q<{ id: string }>(
      `insert into payout_runs (run_no, status, cutoff_at, payout_count, total_paise, provider)
       values ($1, 'processing', now(), 1, 25000, 'cashfree_payouts') returning id`,
      [`PR-SEC-${Date.now().toString(36)}`],
    );
    const [p] = await q<{ id: string }>(
      `insert into payouts (seller_id, period_start, period_end, gross_paise, commission_paise, gst_on_commission_paise, tcs_paise, tds_paise,
         net_paise, status, run_id, provider_ref)
       values ($1, now() - interval '7 days', now(), 25000, 0, 0, 0, 0, 25000, $2, $3, 'po_sec_test') returning id`,
      [s.sellerId, status, run!.id],
    );
    return { payoutId: p!.id, runId: run!.id, sellerId: s.sellerId };
  }
  const payout = async (id: string) =>
    (await q<{ status: string; utr: string | null; failure_reason: string | null }>(`select status, utr, failure_reason from payouts where id = $1`, [id]))[0]!;

  it("still in progress at Cashfree → can't be marked failed or released", async () => {
    const p = await cashfreePayout("processing");
    fake.getTransfer.mockResolvedValue({ transfer_id: "po_sec_test", status: "PENDING" });
    expectError(await rpc("admin.money.failPayout", { payoutId: p.payoutId, reason: "Seller says nothing arrived" }, finance.token), "CONFLICT");
    expect((await payout(p.payoutId)).status).toBe("processing");

    const f = await cashfreePayout("failed");
    expectError(await rpc("admin.money.releasePayout", { payoutId: f.payoutId, reason: "Pay it next week" }, finance.token), "CONFLICT");
    expect((await q(`select 1 from payouts where id = $1 and status = 'failed'`, [f.payoutId])).length).toBe(1);
  });

  it("paid at Cashfree → recorded as paid instead, once, with a balanced entry", async () => {
    const p = await cashfreePayout("processing");
    fake.getTransfer.mockResolvedValue({ transfer_id: "po_sec_test", status: "SUCCESS", transfer_utr: "UTRSEC123" });
    expectError(await rpc("admin.money.failPayout", { payoutId: p.payoutId, reason: "Looks stuck" }, finance.token), "CONFLICT");
    expect(await payout(p.payoutId)).toMatchObject({ status: "paid", utr: "UTRSEC123" });
    const lines = await q<{ d: string; c: string }>(
      `select sum(l.debit_paise) as d, sum(l.credit_paise) as c from journal_entries e join ledger_lines l on l.entry_id = e.id
       where e.kind = 'payout' and e.ref_id = $1`,
      [p.payoutId],
    );
    expect(Number(lines[0]!.d)).toBe(25000);
    expect(Number(lines[0]!.c)).toBe(25000);
  });

  it("failed, rejected or reversed at Cashfree (or no such transfer) → marked failed, then released", async () => {
    for (const answer of ["FAILED", "REJECTED", "REVERSED", "404"]) {
      const p = await cashfreePayout("processing");
      if (answer === "404") fake.getTransfer.mockImplementation(rejectWith(new CashfreeError("not found", 404)));
      else fake.getTransfer.mockResolvedValue({ transfer_id: "po_sec_test", status: answer });
      await ok("admin.money.failPayout", { payoutId: p.payoutId, reason: "Bank returned it" }, finance.token);
      const after = await payout(p.payoutId);
      expect(after.status, answer).toBe("failed");
      expect(after.failure_reason, answer).toMatch(/Bank returned it/);
      await ok("admin.money.releasePayout", { payoutId: p.payoutId, reason: "Pay it in the next run" }, finance.token);
    }
  });

  it("Cashfree can't be reached → nothing changes", async () => {
    const p = await cashfreePayout("processing");
    fake.getTransfer.mockImplementation(rejectWith(new TypeError("fetch failed")));
    expectError(await rpc("admin.money.failPayout", { payoutId: p.payoutId, reason: "Looks stuck" }, finance.token), "CONFLICT");
    expect((await payout(p.payoutId)).status).toBe("processing");
  });
});

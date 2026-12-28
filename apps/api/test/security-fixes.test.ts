/**
 * Regression tests for the admin-panel security review (December 2026). Each test failed before its fix.
 * Cashfree-dependent cases (refund timeouts, failing or releasing a Cashfree payout) are in security-cashfree.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { db } from "../src/db";
import { sendPendingRefunds } from "../src/jobs";
import { runReconciliation } from "../src/lib/reconcile";
import { loadSellerStates, sendRun } from "../src/modules/admin/money-service";
import { expectError, newCustomer, newPhone, ok, ORIGIN, place, q, rpc, shop, signIn, signInWithoutMfa, type Shop } from "./helpers";

/** A fresh staff member with exactly this role (second step already passed, like a real admin-panel session). */
async function staff(role: string) {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1, name = $2 where phone_number = $3 returning id`, [role, `Sec ${role}`, phone]);
  return { token, id: u!.id };
}

/** Same, but the session never passed the admin second step (e.g. a phone-code session from the shop site). */
async function staffWithoutMfa(role: string) {
  const phone = newPhone();
  const token = await signInWithoutMfa(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1 where phone_number = $2 returning id`, [role, phone]);
  return { token, id: u!.id };
}

let savedApprovals: unknown = null;
async function setRefundLimit(paise: number) {
  await q(
    `insert into settings (key, value) values ('approvals', $1::jsonb)
     on conflict (key) do update set value = settings.value || excluded.value`,
    [JSON.stringify({ refundSelfLimitPaise: paise })],
  );
}

/** A sellable variant of `s` with stock now. */
async function inStock(s: Shop) {
  const [v] = await q<{ id: string }>(
    `select v.id from product_variants v join products p on p.id = v.product_id join inventory i on i.variant_id = v.id
     where p.store_id = $1 and p.status = 'active' and v.is_active order by v.price_paise desc, v.sku limit 1`,
    [s.storeId],
  );
  const bumped = await q(`update inventory set on_hand = on_hand + 20 where variant_id = $1 and on_hand - reserved < 5 returning variant_id`, [v!.id]);
  if (bumped.length) addedStock.set(v!.id, (addedStock.get(v!.id) ?? 0) + 20);
  return v!.id;
}
/** Stock this file put on shared demo shelves, taken back in afterAll so later files see the seeded stock levels. */
const addedStock = new Map<string, number>();

/** A paid online order for `s`; returns its seller order id (confirmed). */
async function paidOrder(s: Shop) {
  const c = await newCustomer();
  const o = await place(c, [{ variantId: await inStock(s), qty: 1 }], "online");
  await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
  return { so: o.sellerOrderIds[0]!, orderId: o.orderId, customer: c };
}

/** Moves a confirmed order to a later status directly, taking its stock off the shelf the way packing does. */
async function forceStatus(so: string, status: string, extra = "") {
  await q(
    `update inventory i set on_hand = i.on_hand - oi.qty, reserved = i.reserved - oi.qty
     from order_items oi where oi.seller_order_id = $1 and i.variant_id = oi.variant_id`,
    [so],
  );
  await q(`update seller_orders set status = $2 ${extra} where id = $1`, [so, status]);
}

const refundsOf = (so: string) =>
  q<{ id: string; status: string; amount_paise: string; initiated_by: string | null }>(
    `select id, status, amount_paise, initiated_by from refunds where seller_order_id = $1 order by created_at`,
    [so],
  );
const approvalFor = (refundId: string) =>
  q<{ id: string; status: string }>(`select id, status from approval_requests where kind = 'refund_over_limit' and entity_id = $1`, [refundId]);

let support: Awaited<ReturnType<typeof staff>>;
let finance: Awaited<ReturnType<typeof staff>>;
let finance2: Awaited<ReturnType<typeof staff>>;
let admin: Awaited<ReturnType<typeof staff>>;
let s104: Shop;

beforeAll(async () => {
  const [a] = await q<{ value: unknown }>(`select value from settings where key = 'approvals'`);
  savedApprovals = a?.value ?? null;
  [support, finance, finance2, admin] = [await staff("support"), await staff("finance"), await staff("finance"), await staff("admin")];
  s104 = await shop(104);
});

afterAll(async () => {
  // Whatever of the added stock is still free goes back off the shelf (sold units already left with their orders).
  for (const [variantId, added] of addedStock)
    await q(`update inventory set on_hand = on_hand - least($2::int, on_hand - reserved) where variant_id = $1`, [variantId, added]);
  if (savedApprovals === null) await q(`delete from settings where key = 'approvals'`);
  else await q(`update settings set value = $1::jsonb where key = 'approvals'`, [JSON.stringify(savedApprovals)]);
});

// ---------------------------------------------------------------------------------------------------------------------
describe("Better Auth's own admin routes are closed", () => {
  it("set-role, create-user, list-users and impersonate-user answer 404 even for an admin session", async () => {
    const phone = newPhone();
    const token = await signInWithoutMfa(phone);
    await q(`update users set role = 'admin', two_factor_enabled = true where phone_number = $1`, [phone]);
    const [u] = await q<{ id: string }>(`select id from users where phone_number = $1`, [phone]);
    const h = { "content-type": "application/json", origin: "http://localhost:3002", authorization: `Bearer ${token}` };
    const calls: [string, string, unknown][] = [
      ["POST", "/api/auth/admin/set-role", { userId: u!.id, role: ["admin", "superadmin"] }],
      ["POST", "/api/auth/admin/create-user", { email: `x-${Date.now()}@evil.test`, password: "attacker-password-123", name: "x", role: "superadmin" }],
      ["POST", "/api/auth/admin/list-users", {}],
      ["GET", "/api/auth/admin/list-users?limit=3", null],
      ["POST", "/api/auth/admin/impersonate-user", { userId: u!.id }],
    ];
    for (const [method, path, body] of calls) {
      const r = await app.request(path, { method, headers: h, body: body === null ? undefined : JSON.stringify(body) });
      expect(r.status, `${method} ${path}`).toBe(404);
    }
    const [after] = await q<{ role: string }>(`select role from users where id = $1`, [u!.id]);
    expect(after!.role).toBe("admin");
    expect((await q(`select 1 from users where email like 'x-%@evil.test'`)).length).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("staff refunds above the limit always wait for a second person", () => {
  it("admin.orderTransition to rejected, return received and back at the shop holds the refund it queues", async () => {
    await setRefundLimit(100);
    const cases: { from: string | null; to: string; extra?: string }[] = [
      { from: null, to: "rejected" },
      { from: "return_picked", to: "return_received", extra: ", delivered_at = now() - interval '2 days'" },
      { from: "rto_initiated", to: "rto_delivered" },
    ];
    for (const c of cases) {
      const { so } = await paidOrder(s104);
      if (c.from) await forceStatus(so, c.from, c.extra ?? "");
      await ok("admin.orderTransition", { sellerOrderId: so, to: c.to, note: "Support moved it" }, support.token);
      const [rf] = await refundsOf(so);
      expect(rf, c.to).toBeDefined();
      expect(rf!.status, c.to).toBe("awaiting_approval");
      expect(rf!.initiated_by, c.to).toBe(support.id);
      const [appr] = await approvalFor(rf!.id);
      expect(appr?.status, c.to).toBe("pending");
      // The worker never sends it.
      await sendPendingRefunds(db);
      expect((await refundsOf(so))[0]!.status, c.to).toBe("awaiting_approval");
    }
  });

  it("under the limit the refund still goes out at once", async () => {
    await setRefundLimit(100_000_000);
    const { so } = await paidOrder(s104);
    await ok("admin.orderTransition", { sellerOrderId: so, to: "rejected", note: "Out of stock" }, support.token);
    expect((await refundsOf(so))[0]!.status).toBe("pending");
  });

  it("own-store actions by staff hold a refund above the limit too", async () => {
    const [own] = await q<{ seller_id: string; store_id: string }>(
      `select se.id as seller_id, st.id as store_id from sellers se join stores st on st.seller_id = se.id where se.is_platform_owned limit 1`,
    );
    const [v] = own
      ? await q<{ id: string }>(
          `select v.id from product_variants v join products p on p.id = v.product_id join inventory i on i.variant_id = v.id
           where p.store_id = $1 and p.status = 'active' and v.is_active and i.on_hand - i.reserved > 0 limit 1`,
          [own.store_id],
        )
      : [];
    if (!v) return; // No own-store product seeded: nothing to order.
    await setRefundLimit(100);
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "online");
    await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
    const catalog = await staff("catalog");
    await ok("admin.ownStore.orderAction", { id: o.sellerOrderIds[0]!, action: "reject", reason: "Out of stock" }, catalog.token);
    const [rf] = await refundsOf(o.sellerOrderIds[0]!);
    expect(rf!.status).toBe("awaiting_approval");
    expect((await approvalFor(rf!.id))[0]?.status).toBe("pending");
  });

  it("split refunds: the limit counts every staff refund on the order, so the one that crosses it waits", async () => {
    await setRefundLimit(1_000);
    const { so } = await paidOrder(s104);
    const statuses: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await rpc<{ status: string }>(
        "admin.orderActions.refund",
        { sellerOrderId: so, kind: "amount", amountPaise: 1_000, reason: `Part ${i + 1}` },
        support.token,
      );
      if (r.status !== 200) break; // nothing refundable left on a cheap order
      statuses.push(r.body.status);
    }
    expect(statuses.length).toBeGreaterThanOrEqual(2);
    expect(statuses[0]).toBe("pending");
    expect(statuses.slice(1).every((s) => s === "awaiting_approval")).toBe(true);
  });

  it("a refund rejected in the approvals inbox can't then be approved from the refund queue", async () => {
    await setRefundLimit(100);
    const { so } = await paidOrder(s104);
    const r = await ok<{ refundId: string; status: string; approvalId: string }>(
      "admin.orderActions.refund",
      { sellerOrderId: so, kind: "full", reason: "Customer complaint" },
      support.token,
    );
    expect(r.status).toBe("awaiting_approval");
    await ok("admin.approvals.decide", { id: r.approvalId, decision: "reject", note: "Not justified" }, finance2.token);
    // The inbox rejection closes the held refund too, with the rejection note as the reason.
    const [rf] = await refundsOf(so);
    expect(rf!.status).toBe("rejected");
    expect((await q(`select decision_note from refunds where id = $1`, [r.refundId]))[0]!.decision_note).toBe("Not justified");
    expectError(await rpc("admin.refundDecision", { id: r.refundId, decision: "approve" }, finance.token), "CONFLICT");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("staff file routes use the same session checks as the admin panel", () => {
  const get = (path: string, token: string) =>
    app.request(path, { headers: { origin: ORIGIN, authorization: `Bearer ${token}`, "x-forwarded-for": "10.200.0.1" } });
  const missing = "01a2ad97-0000-7000-8000-000000000000";

  it("a staff session that never passed the second step is refused (401), and so is an idle one", async () => {
    const noMfa = await staffWithoutMfa("admin");
    for (const path of [`/admin/kyc/${missing}`, `/admin/proof/${missing}`, `/admin/exports/${missing}/file?exp=1&sig=x`]) {
      const r = await get(path, noMfa.token);
      expect(r.status, path).toBe(401);
    }
    const up = await app.request(`/upload/kyc?sellerId=${missing}`, {
      method: "POST",
      headers: { origin: ORIGIN, authorization: `Bearer ${noMfa.token}` },
      body: new FormData(),
    });
    expect(up.status).toBe(401);

    // With the second step it gets through to the lookup (nothing there).
    const good = await staff("admin");
    expect((await get(`/admin/kyc/${missing}`, good.token)).status).toBe(404);
    // 15 minutes without activity: refused and the session ended.
    const idle = await staff("admin");
    await q(`update sessions set updated_at = now() - interval '20 minutes' where token = $1`, [idle.token]);
    expect((await get(`/admin/kyc/${missing}`, idle.token)).status).toBe(401);
    expect((await q(`select 1 from sessions where token = $1`, [idle.token])).length).toBe(0);
    // A role without the permission: 403 for papers.
    const cat = await staff("catalog");
    expect((await get(`/admin/kyc/${missing}`, cat.token)).status).toBe(403);
  });

  it("return photos and invoices: the staff branch needs a verified admin session", async () => {
    const { so, customer } = await paidOrder(s104);
    const [m] = await q<{ id: string }>(
      `insert into media (owner_type, owner_id, uploaded_by, storage_key, mime, status) values ('return', $1, $2, 'nope/missing.webp', 'image/webp', 'ready') returning id`,
      [so, customer.userId],
    );
    const noMfa = await staffWithoutMfa("support");
    const photo = await get(`/returns/photo/${m!.id}`, noMfa.token);
    expect(photo.status).toBe(404);
    expect(((await photo.json()) as { message: string }).message).toBe("Not found");
    const good = await staff("support");
    const photo2 = await get(`/returns/photo/${m!.id}`, good.token);
    // Allowed through: the (fake) file just isn't in storage.
    expect(((await photo2.json()) as { message: string }).message).toBe("The photo is missing from storage.");

    const inv = await get(`/pdf/invoice/${so}`, noMfa.token);
    expect(inv.status).toBe(404);
    expect(((await inv.json()) as { message: string }).message).toBe("Invoice not found.");
    const inv2 = await get(`/pdf/invoice/${so}`, good.token);
    expect(inv2.status === 200 || ((await inv2.clone().json()) as { message: string }).message !== "Invoice not found.").toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("customer blocking can't touch staff or shop accounts", () => {
  it("unblocking a deactivated staff member is refused; they stay blocked", async () => {
    const victim = await staff("finance");
    await q(`update users set banned = true, ban_reason = 'Deactivated by the owner' where id = $1`, [victim.id]);
    expectError(
      await rpc("admin.customer.setBlock", { id: victim.id, blocked: false, reason: "Bringing them back" }, admin.token),
      "BAD_REQUEST",
    );
    const [u] = await q<{ banned: boolean }>(`select banned from users where id = $1`, [victim.id]);
    expect(u!.banned).toBe(true);
    // A shop owner too.
    const [owner] = await q<{ id: string }>(`select owner_user_id as id from sellers where id = $1`, [s104.sellerId]);
    expectError(await rpc("admin.customer.setBlock", { id: owner!.id, blocked: false, reason: "Unblock" }, admin.token), "BAD_REQUEST");
  });

  it("a data correction can't change a staff or shop account's email", async () => {
    for (const role of ["support", "finance", "catalog", "seller"]) {
      const target = await staff(role);
      const dr = await ok<{ id: string }>(
        "admin.dataRequests.create",
        { userId: target.id, kind: "correction", source: "email", details: "Please change my email" },
        admin.token,
      );
      const email = `takeover-${role}-${Date.now()}@evil.test`;
      expectError(await rpc("admin.dataRequests.correct", { id: dr.id, email, note: "As asked" }, admin.token), "BAD_REQUEST");
      expect((await q(`select 1 from users where email = $1`, [email])).length).toBe(0);
    }
  });

  it("a password reset by email is refused for every staff role, not only admins", async () => {
    for (const role of ["support", "finance", "catalog"]) {
      const email = `reset-${role}-${Date.now()}@neikart.test`;
      await q(`insert into users (name, email, email_verified, role) values ('Reset test', $1, true, $2)`, [email, role]);
      const r = await app.request("/api/auth/request-password-reset", {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": `10.201.0.${Math.floor(Math.random() * 200) + 1}` },
        body: JSON.stringify({ email, redirectTo: `${ORIGIN}/account/reset-password` }),
      });
      expect(r.status).toBe(200);
      const tokens = await q(
        `select 1 from verifications v join users u on u.id::text = v.value where u.email = $1 and v.identifier like 'reset-password:%'`,
        [email],
      );
      expect(tokens.length, role).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("payouts are checked again when the money is sent", () => {
  /** A seller with a verified primary account, approved long ago, and one payable order. */
  async function payableSeller(s: Shop) {
    await q(`update sellers set status = 'active', approved_at = now() - interval '90 days' where id = $1`, [s.sellerId]);
    await q(`update seller_payout_accounts set is_primary = false where seller_id = $1`, [s.sellerId]);
    const [acc] = await q<{ id: string }>(
      `insert into seller_payout_accounts (seller_id, method, holder_name, account_last4, ifsc, verified_at, is_primary, created_at)
       values ($1, 'bank', 'Test Holder', '1234', 'SBIN0000001', now(), true, now() - interval '1 day') returning id`,
      [s.sellerId],
    );
    await q(`update payout_holds set released_at = now() where seller_id = $1 and released_at is null`, [s.sellerId]);
    const { so } = await paidOrder(s);
    await forceStatus(so, "delivered", ", delivered_at = now() - interval '9 days', return_by = now() - interval '2 days'");
    return { accountId: acc!.id, so };
  }
  async function closeOpenRuns() {
    for (const r of await q<{ id: string; status: string }>(`select id, status from payout_runs where status in ('draft','pending_approval','approved','processing')`)) {
      if (r.status === "draft" || r.status === "pending_approval") await ok("admin.money.cancelRun", { id: r.id, reason: "Test clean-up" }, finance.token);
      else await q(`update payout_runs set status = 'cancelled' where id = $1`, [r.id]);
    }
  }
  /** Makes a run, then marks it approved without sending (the send happens later, as on payout day). */
  async function approvedRun() {
    const run = await ok<{ id: string }>("admin.money.createRun", { provider: "simulator", note: "Security test" }, finance.token);
    await q(`update payout_runs set status = 'approved', approved_by = $2 where id = $1`, [run.id, finance.id]);
    return run.id;
  }
  const payoutOf = (runId: string, sellerId: string) =>
    q<{ id: string; status: string; failure_reason: string | null; payout_account_id: string | null; adjustments_paise: string; net_paise: string }>(
      `select id, status, failure_reason, payout_account_id, adjustments_paise, net_paise from payouts where run_id = $1 and seller_id = $2`,
      [runId, sellerId],
    ).then((r) => r[0]!);

  afterAll(closeOpenRuns);

  it("a payout account changed after the run was made is not paid; it waits with a reason", async () => {
    await closeOpenRuns();
    const s = await shop(105);
    const { accountId } = await payableSeller(s);
    const runId = await approvedRun();
    expect((await payoutOf(runId, s.sellerId)).payout_account_id).toBe(accountId);
    // The seller (or someone with their login) swaps in a new, verified account after the run was checked.
    await q(
      `insert into seller_payout_accounts (seller_id, method, holder_name, upi_id, verified_at, is_primary) values ($1, 'upi', 'Someone Else', 'someone@upi', now(), true)`,
      [s.sellerId],
    );
    await sendRun(db, null, runId);
    const p = await payoutOf(runId, s.sellerId);
    expect(p.status).toBe("failed");
    expect(p.failure_reason).toMatch(/payout account changed/);
    // Retrying doesn't get round it.
    expectError(await rpc("admin.money.retryPayout", { payoutId: p.id }, finance.token), "CONFLICT");
    await ok("admin.money.releasePayout", { payoutId: p.id, reason: "Account changed, check it first" }, finance.token);
    await closeOpenRuns();
  });

  it("an account no longer verified, or a seller suspended after approval, is not paid", async () => {
    await closeOpenRuns();
    const s = await shop(105);
    const { accountId } = await payableSeller(s);
    let runId = await approvedRun();
    await q(`update seller_payout_accounts set verified_at = null where id = $1`, [accountId]);
    await sendRun(db, null, runId);
    let p = await payoutOf(runId, s.sellerId);
    expect(p.status).toBe("failed");
    expect(p.failure_reason).toMatch(/isn't verified/);
    await ok("admin.money.releasePayout", { payoutId: p.id, reason: "Unverified account" }, finance.token);
    await closeOpenRuns();

    await q(`update seller_payout_accounts set verified_at = now() where id = $1`, [accountId]);
    runId = await approvedRun();
    await q(`update sellers set status = 'suspended' where id = $1`, [s.sellerId]);
    await sendRun(db, null, runId);
    p = await payoutOf(runId, s.sellerId);
    expect(p.status).toBe("failed");
    expect(p.failure_reason).toMatch(/suspended/);
    expect((await q(`select 1 from journal_entries where kind = 'payout' and ref_id = $1`, [p.id])).length).toBe(0);
    await q(`update sellers set status = 'active' where id = $1`, [s.sellerId]);
    await ok("admin.money.releasePayout", { payoutId: p.id, reason: "Seller was suspended" }, finance.token);
    await closeOpenRuns();
  });

  it("a refund after the order was paid out is taken back from the seller's next payout", async () => {
    await closeOpenRuns();
    await setRefundLimit(100_000_000);
    const s = await shop(105);
    const { so } = await payableSeller(s);
    const runId = await approvedRun();
    await sendRun(db, null, runId);
    expect((await payoutOf(runId, s.sellerId)).status).toBe("paid");
    const before = (await loadSellerStates(db, s.sellerId))[0]!.adjustmentsPaise;

    const r = await ok<{ refundId: string; status: string }>(
      "admin.orderActions.refund",
      { sellerOrderId: so, kind: "amount", amountPaise: 1_000, reason: "Damaged item" },
      support.token,
    );
    expect(r.status).toBe("pending");
    await sendPendingRefunds(db);
    const [debit] = await q<{ d: string }>(
      `select coalesce(sum(l.debit_paise - l.credit_paise), 0) as d from journal_entries e join ledger_lines l on l.entry_id = e.id
       join ledger_accounts a on a.id = l.account_id where e.ref_type = 'refund' and e.ref_id = $1 and a.code = $2`,
      [r.refundId, `seller_payable:${s.sellerId}`],
    );
    const taken = Number(debit!.d);
    expect(taken).toBeGreaterThan(0);
    // Carried as a negative adjustment into the next payout.
    expect((await loadSellerStates(db, s.sellerId))[0]!.adjustmentsPaise).toBe(before - taken);

    await payableSeller(s);
    const next = await approvedRun();
    const p = await payoutOf(next, s.sellerId);
    expect(Number(p.adjustments_paise)).toBe(before - taken);
    await sendRun(db, null, next);
    expect((await payoutOf(next, s.sellerId)).status).toBe("paid");
    expect((await loadSellerStates(db, s.sellerId))[0]!.adjustmentsPaise).toBe(0);
    const unbalanced = await q(
      `select e.id from journal_entries e join ledger_lines l on l.entry_id = e.id group by e.id having sum(l.debit_paise) <> sum(l.credit_paise)`,
    );
    expect(unbalanced).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("reconciliation", () => {
  it("an open difference that only fell out of the look-back window stays open; one inside it is closed when matched", async () => {
    const { orderId } = await paidOrder(s104);
    const [pay] = await q<{ id: string }>(`select id from payments where order_id = $1`, [orderId]);
    const { orderId: recentOrder } = await paidOrder(s104);
    const [recent] = await q<{ id: string }>(`select id from payments where order_id = $1`, [recentOrder]);
    await q(`update payments set created_at = now() - interval '30 days' where id = $1`, [pay!.id]);
    const old = `sec-old-${Date.now()}`;
    const fresh = `sec-new-${Date.now()}`;
    await q(
      `insert into reconciliation_items (source, kind, provider_ref, payment_id, details) values
         ('cashfree_pg', 'amount_mismatch', $1, $2, '{"summary":"old"}'::jsonb),
         ('cashfree_pg', 'amount_mismatch', $3, $4, '{"summary":"new"}'::jsonb)`,
      [old, pay!.id, fresh, recent!.id],
    );
    await runReconciliation(db);
    const rows = await q<{ provider_ref: string; status: string }>(
      `select provider_ref, status from reconciliation_items where provider_ref = any($1::text[])`,
      [[old, fresh]],
    );
    expect(rows.find((r) => r.provider_ref === old)?.status).toBe("open");
    expect(rows.find((r) => r.provider_ref === fresh)?.status).toBe("resolved");
  });
});

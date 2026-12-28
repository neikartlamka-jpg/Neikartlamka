import { randomUUID } from "node:crypto";
import { db } from "../../src/db";
import { journalForOrder } from "../../src/modules/orders/service";
import { newCustomer, ok, place, q, RIDER_PHONE, rpc, shop, type Shop } from "../helpers";
import type { Ctx, Group } from "./framework";

/**
 * Money (phase2plan.md 4.8): payout runs (simulator above the two-person limit, bank file with references, a
 * returned payment retried, failed and released, a cancelled draft), holds, two-person adjustments and their
 * reversal, reconciliation and a COD cash hand-in. Payout runs pay every seller with money due, exactly as
 * admin-money.test.ts does; every run this group opens is finished or cancelled before it ends.
 */

/** A paid online order for `s`, delivered nine days ago and past its return window: payable in the next run. */
async function deliveredOrder(s: Shop) {
  const [v] = await q<{ id: string }>(
    `select v.id from product_variants v join products p on p.id = v.product_id join inventory i on i.variant_id = v.id
     where p.store_id = $1 and p.status = 'active' and v.is_active order by v.price_paise desc, v.sku limit 1`,
    [s.storeId],
  );
  await q(`update inventory set on_hand = on_hand + 20 where variant_id = $1 and on_hand - reserved < 5`, [v!.id]);
  const c = await newCustomer();
  const o = await place(c, [{ variantId: v!.id, qty: 1 }], "online");
  await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
  const so = o.sellerOrderIds[0]!;
  await q(
    `update inventory i set on_hand = i.on_hand - oi.qty, reserved = i.reserved - oi.qty
       from order_items oi where oi.seller_order_id = $1 and i.variant_id = oi.variant_id`,
    [so],
  );
  await q(`update seller_orders set status = 'delivered', delivered_at = now() - interval '9 days', return_by = now() - interval '2 days' where id = $1`, [so]);
  return so;
}

const setRunLimit = (paise: number) =>
  q(
    `insert into settings (key, value) values ('approvals', $1::jsonb)
     on conflict (key) do update set value = settings.value || excluded.value`,
    [JSON.stringify({ payoutRunLimitPaise: paise })],
  );

/** Open runs left by earlier files would block a new one (one open run at a time). */
async function closeOpenRuns(c: Ctx) {
  const open = await q<{ id: string; status: string }>(`select id, status from payout_runs where status in ('draft','pending_approval','approved','processing')`);
  for (const r of open) {
    if (r.status === "draft" || r.status === "pending_approval") await ok("admin.money.cancelRun", { id: r.id, reason: "Audit coverage clean-up" }, c.owner.token);
    else await q(`update payout_runs set status = 'cancelled' where id = $1`, [r.id]);
  }
}

type RunDetail = { payouts: { id: string; sellerId: string; status: string }[] };
const runPayouts = async (c: Ctx, id: string) => (await ok<RunDetail>("admin.money.run", { id }, c.owner.token)).payouts;

export const group: Group = {
  name: "money",
  async setup(c) {
    c.fx.approvals = (await q<{ value: unknown }>(`select value from settings where key = 'approvals'`))[0]?.value ?? null;
    [c.fx.a, c.fx.b] = await Promise.all([shop(106), shop(107)]);
    await closeOpenRuns(c);
    const [rider] = await q<{ id: string }>(`select id from users where phone_number = $1`, [RIDER_PHONE]);
    c.fx.riderId = rider!.id;
  },
  steps: [
    // A simulator run above the limit: the second admin makes and submits it, the owner approves, then sends it.
    {
      path: "admin.money.createRun",
      label: "simulator, above the two-person limit",
      as: (c) => c.admin2,
      input: async (c) => {
        await deliveredOrder(c.fx.a);
        await setRunLimit(100);
        return { provider: "simulator", note: "Audit coverage run" };
      },
      after: (out: { id: string }, c) => {
        c.fx.simRun = out.id;
      },
    },
    {
      path: "admin.money.approveRun",
      label: "submitted for a second approver",
      as: (c) => c.admin2,
      input: (c) => ({ id: c.fx.simRun, reason: "Weekly payouts" }),
      after: (out: { status: string; approvalId: string }, c) => {
        if (out.status !== "pending_approval") throw new Error(`expected pending_approval, got ${out.status}`);
        c.fx.runApproval = out.approvalId;
      },
    },
    {
      path: "admin.approvals.decide",
      label: "payout run approved by the owner",
      input: (c) => ({ id: c.fx.runApproval, decision: "approve", note: "Checked the list" }),
    },
    {
      path: "admin.money.sendRun",
      input: (c) => ({ id: c.fx.simRun }),
      after: () => setRunLimit(5_000_000),
    },

    // A bank-file run: approved and "sent" at once, then the bank file, references, and a returned payment.
    {
      path: "admin.money.createRun",
      label: "bank file",
      input: async (c) => {
        await setRunLimit(5_000_000);
        await deliveredOrder(c.fx.a);
        await deliveredOrder(c.fx.b);
        return { provider: "bank_file" };
      },
      after: (out: { id: string }, c) => {
        c.fx.bankRun = out.id;
      },
    },
    {
      path: "admin.money.approveRun",
      label: "within the limit, sent at once",
      input: (c) => ({ id: c.fx.bankRun, reason: "Weekly payouts" }),
      after: async (_out, c) => {
        const processing = (await runPayouts(c, c.fx.bankRun)).filter((p) => p.status === "processing");
        if (processing.length < 2) throw new Error(`need two payouts being sent, got ${processing.length}`);
        c.fx.paidPayout = processing[0]!.id;
        c.fx.returnedPayout = processing[1]!.id;
      },
    },
    { path: "admin.money.bankFile", input: (c) => ({ id: c.fx.bankRun }) },
    { path: "admin.money.recordUtr", input: (c) => ({ payoutId: c.fx.paidPayout, utr: `AUD${Date.now()}`.slice(0, 20) }) },
    { path: "admin.money.failPayout", label: "bank returned it", input: (c) => ({ payoutId: c.fx.returnedPayout, reason: "Account closed" }) },
    { path: "admin.money.retryPayout", input: (c) => ({ payoutId: c.fx.returnedPayout }) },
    { path: "admin.money.failPayout", label: "returned again", input: (c) => ({ payoutId: c.fx.returnedPayout, reason: "Returned again" }) },
    {
      path: "admin.money.releasePayout",
      input: (c) => ({ payoutId: c.fx.returnedPayout, reason: "Pay next week" }),
      after: async (_out, c) => {
        // The rest of the run is paid, so the run finishes.
        for (const p of await runPayouts(c, c.fx.bankRun))
          if (p.status === "processing") await ok("admin.money.recordUtr", { payoutId: p.id, utr: `AUD${p.id.replaceAll("-", "").slice(0, 16)}` }, c.owner.token);
      },
    },

    // The released payout's orders are due again: a draft run with them, cancelled.
    {
      path: "admin.money.createRun",
      label: "draft to cancel",
      input: () => ({ provider: "simulator" }),
      after: (out: { id: string }, c) => {
        c.fx.draftRun = out.id;
      },
    },
    { path: "admin.money.cancelRun", input: (c) => ({ id: c.fx.draftRun, reason: "Not needed this week" }) },

    // Holds.
    {
      path: "admin.money.createHold",
      input: (c) => ({ sellerId: c.fx.b.sellerId, reason: "Complaint being checked" }),
      after: (out: { id: string }, c) => {
        c.fx.hold = out.id;
      },
    },
    { path: "admin.money.releaseHold", input: (c) => ({ id: c.fx.hold, note: "Complaint closed" }) },

    // A manual adjustment always needs a second person; so does its reversal. Net effect on the shop: nothing.
    {
      path: "admin.money.requestAdjustment",
      as: (c) => c.admin2,
      input: (c) => ({ sellerId: c.fx.a.sellerId, direction: "credit", amountPaise: 10_000, reason: "Audit coverage goodwill credit", idempotencyKey: randomUUID() }),
      after: (out: { status: string; approvalId: string }, c) => {
        if (out.status !== "pending_approval") throw new Error(`expected pending_approval, got ${out.status}`);
        c.fx.adjApproval = out.approvalId;
      },
    },
    {
      path: "admin.approvals.decide",
      label: "adjustment approved by the owner",
      input: (c) => ({ id: c.fx.adjApproval, decision: "approve", note: "Agreed with the seller" }),
      after: async (_out, c) => {
        const adj = await ok<{ items: { entryId: string; reason: string }[] }>("admin.money.adjustments", { sellerId: c.fx.a.sellerId }, c.owner.token);
        c.fx.adjEntry = adj.items.find((x) => x.reason === "Audit coverage goodwill credit")!.entryId;
      },
    },
    {
      path: "admin.money.reverseAdjustment",
      as: (c) => c.admin2,
      input: (c) => ({ entryId: c.fx.adjEntry, reason: "Given to the wrong shop", idempotencyKey: randomUUID() }),
      after: (out: { approvalId: string }, c) => {
        c.fx.revApproval = out.approvalId;
      },
    },
    {
      path: "admin.approvals.decide",
      label: "reversal approved by the owner",
      input: (c) => ({ id: c.fx.revApproval, decision: "approve", note: "Yes, wrong shop" }),
    },

    // Reconciliation and COD cash.
    { path: "admin.money.runReconciliation", input: () => ({}) },
    {
      path: "admin.money.recordCodDeposit",
      input: async (c) => {
        const v = (await q<{ id: string }>(
          `select v.id from product_variants v join products p on p.id = v.product_id join inventory i on i.variant_id = v.id
           where p.store_id = $1 and p.status = 'active' and v.is_active and i.on_hand - i.reserved > 0 order by v.price_paise, v.sku limit 1`,
          [c.fx.a.storeId],
        ))[0]!;
        const o = await place(await newCustomer(), [{ variantId: v.id, qty: 1 }], "cod");
        const so = o.sellerOrderIds[0]!;
        await q(`update inventory i set on_hand = i.on_hand - oi.qty, reserved = i.reserved - oi.qty from order_items oi where oi.seller_order_id = $1 and i.variant_id = oi.variant_id`, [so]);
        await q(`update seller_orders set status = 'delivered', delivered_at = now() where id = $1`, [so]);
        const [col] = await q<{ id: string; amount_paise: string }>(
          `insert into cod_collections (seller_order_id, rider_user_id, amount_paise) select id, $2, cod_amount_paise from seller_orders where id = $1 returning id, amount_paise`,
          [so, c.fx.riderId],
        );
        await db.transaction((tx) => journalForOrder(tx, o.orderId, "cod_collect", so));
        return { riderId: c.fx.riderId, collectionIds: [col!.id], countedPaise: Number(col!.amount_paise) - 1_000, note: "Short by ten rupees" };
      },
      after: (out: { ref: string }, c) => {
        c.fx.depositRef = out.ref;
      },
    },
    {
      path: "admin.money.resolveReconciliation",
      input: async (c) => {
        const recon = await ok<{ items: { id: string; providerRef: string | null }[] }>("admin.money.reconciliation", { status: "open", source: "cod" }, c.owner.token);
        return { id: recon.items.find((r) => r.providerRef === c.fx.depositRef)!.id, status: "resolved", note: "Rider paid it back" };
      },
    },
  ],
  async teardown(c) {
    // Put the owner's approval limits back and leave no open run behind.
    if (c.fx.approvals === null) await q(`delete from settings where key = 'approvals'`);
    else await q(`update settings set value = $1::jsonb where key = 'approvals'`, [JSON.stringify(c.fx.approvals)]);
    for (const id of [c.fx.bankRun, c.fx.simRun].filter(Boolean) as string[])
      for (const p of await runPayouts(c, id))
        if (p.status === "processing") await rpc("admin.money.recordUtr", { payoutId: p.id, utr: `AUD${p.id.replaceAll("-", "").slice(0, 16)}` }, c.owner.token);
    await closeOpenRuns(c);
  },
};

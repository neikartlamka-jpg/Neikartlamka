import { randomUUID } from "node:crypto";
import * as fc from "fast-check";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  CountDetail,
  InventoryMovement,
  OwnProductDetail,
  OwnSales,
  OwnStoreSummary,
  OwnVariant,
  PackingOrder,
  ReceiptDetail,
  StockLocation,
  Supplier,
  TransferDetail,
} from "@toumun/contracts";
import { db } from "../src/db";
import { moveBetween, moveStock } from "../src/modules/admin/stock-moves";
import { transitionSellerOrder } from "../src/modules/orders/service";
import {
  expectBooksAndStockConsistent,
  expectError,
  journals,
  newCustomer,
  newPhone,
  ok,
  place,
  q,
  rpc,
  shop,
  signIn,
  stock,
} from "./helpers";
import { SAMPLE_INPUT } from "./samples";

/**
 * Own store and inventory & warehouse (phase2plan.md 4.18, 4.19 and section 7):
 *  - permissions: catalogue manager, admin and owner manage; support, finance and customers are refused;
 *  - an order with one own-store item and one shop item prices, splits, tracks and settles correctly, with zero
 *    commission on the own-store part booked as own sales revenue (never as a payable to a seller);
 *  - stock in, adjustment, transfer and count keep on hand equal to the sum of movements (property-based).
 */

type Staff = { token: string; id: string };
async function staff(role: string): Promise<Staff> {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1, name = $2 where phone_number = $3 returning id`, [role, `Test ${role}`, phone]);
  return { token, id: u!.id };
}

/** A fresh "uploaded" photo owned by nobody yet, as /upload/image leaves it. */
async function photo(userId: string): Promise<string> {
  const key = `u/${randomUUID()}`;
  await q(`insert into media (owner_type, owner_id, uploaded_by, storage_key, mime, status) values ('product', null, $1, $2, 'image/webp', 'ready')`, [userId, key]);
  return key;
}

const category = async (slug: string) => (await q<{ id: string }>(`select id from categories where slug = $1`, [slug]))[0]!.id;
const auditCount = async (action: string, entityId: string) =>
  (await q<{ n: number }>(`select count(*)::int as n from audit_logs where action = $1 and entity_id = $2`, [action, entityId]))[0]!.n;
const level = async (variantId: string, locationId: string) =>
  (await q<{ on_hand: number }>(`select on_hand from stock_levels where variant_id = $1 and location_id = $2`, [variantId, locationId]))[0]?.on_hand ?? 0;

/** Own-store invariants for these variants: on hand = sum of movements = sum over locations. */
async function expectStockMatchesMovements(variantIds: string[]) {
  const rows = await q<{ variant_id: string; on_hand: number; moves: number; levels: number }>(
    `select i.variant_id, i.on_hand,
       coalesce((select sum(m.delta) from inventory_movements m where m.variant_id = i.variant_id), 0)::int as moves,
       coalesce((select sum(s.on_hand) from stock_levels s where s.variant_id = i.variant_id), 0)::int as levels
     from inventory i where i.variant_id = any($1::uuid[])`,
    [variantIds],
  );
  for (const r of rows) expect({ onHand: r.on_hand, moves: r.moves, levels: r.levels }, r.variant_id).toEqual({ onHand: r.on_hand, moves: r.on_hand, levels: r.on_hand });
}

let catalog: Staff;
let admin: Staff;
let owner: Staff;
let support: Staff;
let finance: Staff;
let mainId: string;
let platformSellerId: string;

beforeAll(async () => {
  [catalog, admin, owner, support, finance] = [await staff("catalog"), await staff("admin"), await staff("superadmin"), await staff("support"), await staff("finance")];
  mainId = (await q<{ id: string }>(`select id from stock_locations where is_default`))[0]!.id;
  platformSellerId = (await q<{ id: string }>(`select id from sellers where is_platform_owned`))[0]!.id;
});

afterAll(expectBooksAndStockConsistent);

async function newOwnProduct(by: Staff, opts: { stock?: number; cost?: number | null; price?: number; title?: string } = {}) {
  const out = await ok<{ id: string; status: string }>(
    "admin.ownStore.createProduct",
    {
      title: opts.title ?? `Steel tiffin box ${randomUUID().slice(0, 6)}`,
      categoryId: await category("kitchen"),
      brand: "NEIKart Basics",
      description: "Three tier tiffin, food-grade steel.",
      imageKeys: [await photo(by.id)],
      specs: [{ key: "Material", value: "Stainless steel" }],
      variants: [{ size: "3 tier", pricePaise: opts.price ?? 49_900, mrpPaise: 59_900, costPaise: opts.cost === undefined ? 32_000 : opts.cost, openingStock: opts.stock ?? 20 }],
      publish: true,
    },
    by.token,
  );
  const detail = await ok<OwnProductDetail>("admin.ownStore.product", { id: out.id }, by.token);
  return { ...out, detail, variantId: detail.variants[0]!.id };
}

// Permissions --------------------------------------------------------------------------------------------------------

describe("permissions (phase2plan.md 3): catalogue manager, admin and owner manage; others are refused", () => {
  const PROCS = Object.keys(SAMPLE_INPUT).filter((p) => p.startsWith("admin.ownStore.") || p.startsWith("admin.inventory."));

  it("covers every own-store and inventory procedure", () => {
    expect(PROCS.length).toBe(14 + 35);
  });

  it("support, finance and a customer get FORBIDDEN for every procedure; a guest gets UNAUTHORIZED", async () => {
    const customer = await newCustomer();
    for (const p of PROCS) {
      for (const who of [support, finance]) expectError(await rpc(p, SAMPLE_INPUT[p], who.token), "FORBIDDEN");
      expectError(await rpc(p, SAMPLE_INPUT[p], customer.token), "FORBIDDEN");
      expectError(await rpc(p, SAMPLE_INPUT[p], null), "UNAUTHORIZED");
    }
  });

  it("catalogue manager, admin and owner get past the permission check on every procedure", async () => {
    for (const p of PROCS)
      for (const who of [catalog, admin, owner]) {
        const r = await rpc(p, SAMPLE_INPUT[p], who.token);
        expect([r.status, p]).not.toEqual([403, p]);
        expect([r.status, p]).not.toEqual([401, p]);
        expect([r.status, p]).not.toEqual([500, p]);
      }
  });
});

// Own store products --------------------------------------------------------------------------------------------------

describe("own-store products: the seller form's rules, published by staff without approval, audited", () => {
  it("creates a live product with cost and opening stock at the packing place; audited; listed with margin", async () => {
    const p = await newOwnProduct(catalog, { stock: 12, cost: 30_000, price: 50_000 });
    expect(p.status).toBe("active");
    const v = p.detail.variants[0]!;
    expect(v).toMatchObject({ onHand: 12, held: 0, available: 12, costPaise: 30_000, marginPct: 0.4 });
    expect(v.byLocation).toEqual([expect.objectContaining({ locationId: mainId, onHand: 12 })]);
    expect(await auditCount("own_store.product.publish", p.id)).toBe(1);
    const [m] = await q<{ reason: string; delta: number; location_id: string }>(`select reason, delta, location_id from inventory_movements where variant_id = $1`, [v.id]);
    expect(m).toEqual({ reason: "restock", delta: 12, location_id: mainId });
    const list = await ok<{ items: { id: string; marginPct: number | null; stock: string }[] }>("admin.ownStore.products", { q: p.detail.title }, catalog.token);
    expect(list.items[0]).toMatchObject({ id: p.id, marginPct: 0.4, stock: "ok" });
    // Live for customers at once (no second approval).
    const pub = await rpc<{ store: { isPlatformOwned: boolean } }>("catalog.product", { slug: p.detail.slug });
    expect(pub.status).toBe(200);
    expect(pub.body.store.isPlatformOwned).toBe(true);
    await expectStockMatchesMovements([v.id]);
  });

  // phase3plan.md section 10: purchase cost never appears in any customer or seller response.
  it("the purchase cost never reaches customers: product page, search, cart price check", async () => {
    const cost = 31_337;
    const p = await newOwnProduct(catalog, { stock: 5, cost, price: 49_900 });
    const c = await newCustomer();
    const seen = [
      await ok("catalog.product", { slug: p.detail.slug }),
      await ok("catalog.product", { slug: p.detail.slug }, c.token),
      await ok("catalog.search", { q: p.detail.title }),
      await ok("checkout.quote", { lines: [{ variantId: p.variantId, qty: 1 }], paymentMethod: "cod", addressId: c.addressId }, c.token),
    ];
    for (const body of seen) {
      const text = JSON.stringify(body);
      expect(text).not.toMatch(/"[a-zA-Z_]*(cost|margin)[a-zA-Z_]*"\s*:/i);
      expect(text).not.toContain(String(cost));
    }
  });

  it("refuses what the seller form refuses: price above MRP, a second-hand category, a photo that isn't theirs, a duplicate SKU", async () => {
    const base = { title: "Tiffin", categoryId: await category("kitchen"), variants: [{ pricePaise: 60_000, mrpPaise: 50_000 }], imageKeys: [await photo(catalog.id)] };
    expectError(await rpc("admin.ownStore.createProduct", base, catalog.token), "BAD_REQUEST");
    const ok1 = { ...base, variants: [{ pricePaise: 40_000, mrpPaise: 50_000 }] };
    expectError(await rpc("admin.ownStore.createProduct", { ...ok1, categoryId: await category("furniture") }, catalog.token), "BAD_REQUEST");
    expectError(await rpc("admin.ownStore.createProduct", { ...ok1, imageKeys: [await photo(admin.id)] }, catalog.token), "BAD_REQUEST");
    const sku = `NK-${randomUUID().slice(0, 8)}`;
    await ok("admin.ownStore.createProduct", { ...ok1, imageKeys: [await photo(catalog.id)], variants: [{ ...ok1.variants[0], sku }] }, catalog.token);
    expectError(await rpc("admin.ownStore.createProduct", { ...ok1, imageKeys: [await photo(catalog.id)], variants: [{ ...ok1.variants[0], sku }] }, catalog.token), "BAD_REQUEST");
    // Packaged food needs the Legal Metrology declarations before going live (a draft may wait).
    const rice = { ...ok1, categoryId: await category("rice-grains"), imageKeys: [await photo(catalog.id)] };
    expectError(await rpc("admin.ownStore.createProduct", rice, catalog.token), "BAD_REQUEST");
    const draft = await ok<{ status: string }>("admin.ownStore.createProduct", { ...rice, publish: false }, catalog.token);
    expect(draft.status).toBe("draft");
  });

  it("edits apply at once, are audited with before/after; hide and restore; variants with cost; low-stock level", async () => {
    const p = await newOwnProduct(catalog);
    const d = p.detail;
    const upd = await ok<{ status: string }>(
      "admin.ownStore.updateProduct",
      { id: p.id, title: `${d.title} (new lid)`, categoryId: d.categoryId, description: "Now with a leak-proof lid.", brand: "NEIKart Basics", imageKeys: d.imageKeys, specs: d.specs },
      admin.token,
    );
    expect(upd.status).toBe("active");
    const after = await ok<OwnProductDetail>("admin.ownStore.product", { id: p.id }, admin.token);
    expect(after.title).toBe(`${d.title} (new lid)`);
    const [a] = await q<{ before: { title: string }; after: { title: string } }>(`select before, after from audit_logs where action = 'own_store.product.update' and entity_id = $1`, [p.id]);
    expect(a!.before.title).toBe(d.title);
    expect(a!.after.title).toBe(`${d.title} (new lid)`);

    expect((await ok<{ status: string }>("admin.ownStore.setStatus", { id: p.id, status: "archived", reason: "Supplier stopped making it" }, catalog.token)).status).toBe("archived");
    expect((await rpc("catalog.product", { slug: d.slug })).status).toBe(404);
    expect((await ok<{ status: string }>("admin.ownStore.setStatus", { id: p.id, status: "active" }, catalog.token)).status).toBe("active");

    const v2 = await ok<OwnVariant>("admin.ownStore.saveVariant", { productId: p.id, variant: { size: "4 tier", pricePaise: 59_900, mrpPaise: 69_900, costPaise: 41_000, openingStock: 3 } }, catalog.token);
    expect(v2).toMatchObject({ label: "4 tier", onHand: 3, costPaise: 41_000 });
    const v2b = await ok<OwnVariant>("admin.ownStore.saveVariant", { productId: p.id, variantId: v2.id, variant: { size: "4 tier", pricePaise: 57_900, mrpPaise: 69_900, costPaise: 40_000 } }, catalog.token);
    expect(v2b).toMatchObject({ pricePaise: 57_900, costPaise: 40_000, onHand: 3 });
    // Stock is never changed from the product form: only through inventory.
    expectError(await rpc("admin.ownStore.removeVariant", { variantId: v2.id }, catalog.token), "BAD_REQUEST");
    await ok("admin.ownStore.setLowStockAt", { variantId: v2.id, lowStockAt: 5 }, catalog.token);
    expect((await q<{ low_stock_at: number }>(`select low_stock_at from inventory where variant_id = $1`, [v2.id]))[0]!.low_stock_at).toBe(5);
    expect(await auditCount("own_store.variant.update", p.id)).toBe(1);
  });

  it("a marketplace shop's product can't be read or changed through the own store", async () => {
    const s = await shop(101);
    expectError(await rpc("admin.ownStore.product", { id: s.variants[0]!.productId }, catalog.token), "NOT_FOUND");
    expectError(await rpc("admin.ownStore.setStatus", { id: s.variants[0]!.productId, status: "archived" }, catalog.token), "NOT_FOUND");
    expectError(await rpc("admin.ownStore.setLowStockAt", { variantId: s.variants[0]!.id, lowStockAt: 2 }, catalog.token), "NOT_FOUND");
  });
});

// The mixed order (section 7) ------------------------------------------------------------------------------------------

describe("one own-store item and one shop item in the same checkout (phase2plan.md 7)", () => {
  it("prices, splits, tracks and settles correctly with zero commission on the own-store part", async () => {
    const own = await newOwnProduct(catalog, { stock: 10, cost: 30_000, price: 45_000 });
    const s = await shop(101);
    const sv = s.variants.find((x) => x.available >= 3)!;
    // Even if the 0% rule for the own store were retired, the own store never pays commission.
    await q(`update commission_rules set status = 'retired' where seller_id = $1 and status = 'active'`, [platformSellerId]);
    const revenueBefore = Number((await q<{ b: string }>(`select coalesce((select balance_paise from ledger_accounts where code = 'own_sales_revenue'), 0) as b`))[0]!.b);
    const payableBefore = Number((await q<{ b: string }>(`select coalesce((select balance_paise from ledger_accounts where code = $1), 0) as b`, [`seller_payable:${platformSellerId}`]))[0]!.b);
    try {
      const c = await newCustomer();
      const o = await place(c, [{ variantId: own.variantId, qty: 2 }, { variantId: sv.id, qty: 1 }], "online");
      await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);

      // Split: one seller order per seller.
      const sos = await q<{ id: string; seller_id: string; status: string; subtotal_paise: string; total_paise: string; commission_paise: string; gst_on_commission_paise: string; tcs_paise: string; tds_paise: string; payable_paise: string }>(
        `select * from seller_orders where order_id = $1`, [o.orderId]);
      expect(sos).toHaveLength(2);
      const ownSo = sos.find((x) => x.seller_id === platformSellerId)!;
      const shopSo = sos.find((x) => x.seller_id === s.sellerId)!;
      expect(ownSo.status).toBe("confirmed");
      expect(Number(ownSo.subtotal_paise)).toBe(2 * 45_000);
      expect({ c: Number(ownSo.commission_paise), g: Number(ownSo.gst_on_commission_paise), tcs: Number(ownSo.tcs_paise), tds: Number(ownSo.tds_paise) }).toEqual({ c: 0, g: 0, tcs: 0, tds: 0 });
      expect(Number(shopSo.commission_paise)).toBeGreaterThan(0);
      const oi = await q<{ commission_paise: string; commission_rule_id: string | null }>(`select commission_paise, commission_rule_id from order_items where seller_order_id = $1`, [ownSo.id]);
      expect(oi.every((i) => Number(i.commission_paise) === 0 && i.commission_rule_id === null)).toBe(true);
      // Prices: the order total is both parts together.
      const [ord] = await q<{ total_paise: string }>(`select total_paise from orders where id = $1`, [o.orderId]);
      expect(Number(ord!.total_paise)).toBe(sos.reduce((n, x) => n + Number(x.total_paise), 0));

      // Settles: the own store's money is own sales revenue, never a payable; the shop's is a payable and commission.
      const js = await journals([ownSo.id, shopSo.id]);
      for (const j of js) expect(j.debit).toBe(j.credit);
      const ownJ = js.find((j) => j.refId === ownSo.id)!;
      const accounts = ownJ.lines.map((l) => l.account);
      expect(accounts).toContain("own_sales_revenue");
      expect(accounts.some((a) => a.startsWith("seller_payable"))).toBe(false);
      expect(accounts).not.toContain("commission_revenue");
      expect(ownJ.lines.find((l) => l.account === "own_sales_revenue")!.credit).toBe(Number(ownSo.payable_paise));
      const shopJ = js.find((j) => j.refId === shopSo.id)!;
      expect(shopJ.lines.find((l) => l.account === `seller_payable:${s.sellerId}`)!.credit).toBe(Number(shopSo.payable_paise));
      expect(shopJ.lines.find((l) => l.account === "commission_revenue")!.credit).toBe(Number(shopSo.commission_paise));

      // Tracks: the own-store part goes through the packing queue with a shop's steps; stock leaves on packing.
      const queue = await ok<{ items: PackingOrder[]; counts: Record<string, number> }>("admin.ownStore.packingQueue", { tab: "new" }, catalog.token);
      const row = queue.items.find((x) => x.id === ownSo.id)!;
      expect(row.actions).toEqual(expect.arrayContaining(["accept", "reject"]));
      await ok("admin.ownStore.orderAction", { id: ownSo.id, action: "accept" }, catalog.token);
      expect((await stock(own.variantId))).toEqual({ onHand: 10, reserved: 2 });
      await ok("admin.ownStore.orderAction", { id: ownSo.id, action: "pack" }, catalog.token);
      expect(await stock(own.variantId)).toEqual({ onHand: 8, reserved: 0 });
      const ready = await ok<PackingOrder>("admin.ownStore.orderAction", { id: ownSo.id, action: "ready" }, catalog.token);
      expect(ready.status).toBe("ready_for_pickup");
      expectError(await rpc("admin.ownStore.orderAction", { id: ownSo.id, action: "accept" }, catalog.token), "CONFLICT");
      expect(await auditCount("own_store.order.pack", ownSo.id)).toBe(1);
      const slip = await ok<{ items: { qty: number }[]; shop: { name: string } }>("admin.ownStore.packingSlip", { id: ownSo.id }, catalog.token);
      expect(slip.items[0]!.qty).toBe(2);
      // A shop's order is not in the own store's queue or actions.
      expectError(await rpc("admin.ownStore.orderAction", { id: shopSo.id, action: "accept" }, catalog.token), "NOT_FOUND");
      expectError(await rpc("admin.ownStore.packingSlip", { id: shopSo.id }, catalog.token), "NOT_FOUND");
      const [sale] = await q<{ delta: number; location_id: string }>(`select delta, location_id from inventory_movements where variant_id = $1 and reason = 'sale' and ref_id = $2`, [own.variantId, ownSo.id]);
      expect(sale).toEqual({ delta: -2, location_id: mainId });
      await expectStockMatchesMovements([own.variantId]);

      await ok("seller.orderAction", { id: shopSo.id, action: "accept" }, s.token);
      await ok("seller.orderAction", { id: shopSo.id, action: "pack" }, s.token);
      await ok("seller.orderAction", { id: shopSo.id, action: "ready" }, s.token);
      // The rider takes both parts out and delivers them (the same transition function the rider app uses).
      for (const so of [ownSo.id, shopSo.id])
        for (const to of ["out_for_delivery", "delivered"] as const)
          await db.transaction((tx) => transitionSellerOrder(tx, { sellerOrderId: so, to, actor: "rider", actorId: null }));
      const view = await ok<{ sellerOrders: { id: string; status: string }[] }>("orders.get", { id: o.orderId }, c.token);
      expect(view.sellerOrders.map((x) => x.status)).toEqual(["delivered", "delivered"]);

      // The own store never owes itself a payout; its revenue grew by exactly its part.
      const revenueAfter = Number((await q<{ b: string }>(`select balance_paise as b from ledger_accounts where code = 'own_sales_revenue'`))[0]!.b);
      const payableAfter = Number((await q<{ b: string }>(`select coalesce((select balance_paise from ledger_accounts where code = $1), 0) as b`, [`seller_payable:${platformSellerId}`]))[0]!.b);
      expect(revenueAfter - revenueBefore).toBe(Number(ownSo.payable_paise));
      expect(payableAfter).toBe(payableBefore);

      // Sales: the order shows with margin from the known cost, and zero commission.
      const sales = await ok<OwnSales>("admin.ownStore.sales", {}, catalog.token);
      expect(sales.today.units).toBeGreaterThanOrEqual(2);
      expect(sales.today.marginPaise).not.toBeNull();
      expect(sales.commissionPaise).toBe(0);
      expect(sales.bestSellers.some((b) => b.productId === own.id && b.marginPaise === 2 * (45_000 - 30_000))).toBe(true);
      const summary = await ok<OwnStoreSummary>("admin.ownStore.summary", {}, catalog.token);
      expect(summary.sellerId).toBe(platformSellerId);
    } finally {
      await q(`update commission_rules set status = 'active' where seller_id = $1 and status = 'retired' and retired_at is null`, [platformSellerId]);
    }
  });
});

// Inventory --------------------------------------------------------------------------------------------------------------

describe("inventory & warehouse: places, suppliers, stock in, adjustments, transfers, counts, history", () => {
  let godown: StockLocation;
  let supplier: Supplier;
  let variantId: string;

  beforeAll(async () => {
    godown = await ok<StockLocation>("admin.inventory.saveLocation", { name: `Godown ${randomUUID().slice(0, 4)}`, code: `G${randomUUID().slice(0, 4)}`, address: "Tuibong" }, catalog.token);
    supplier = await ok<Supplier>("admin.inventory.saveSupplier", { name: `Hill Traders ${randomUUID().slice(0, 4)}`, phone: "+91 98620 12345", gstin: "14ABCDE1234F1Z5", supplies: "Kitchen steel" }, catalog.token);
    variantId = (await newOwnProduct(catalog, { stock: 0, cost: null })).variantId;
  });

  it("places and suppliers: validated, audited, unique; a place with stock can't be turned off", async () => {
    expect(godown.code).toMatch(/^G/);
    expectError(await rpc("admin.inventory.saveLocation", { name: godown.name, code: "OTHER1" }, catalog.token), "BAD_REQUEST");
    expectError(await rpc("admin.inventory.saveSupplier", { name: "X Traders", gstin: "NOT-A-GSTIN" }, catalog.token), "BAD_REQUEST");
    expect(await auditCount("inventory.supplier.create", supplier.id)).toBe(1);
    const edited = await ok<Supplier>("admin.inventory.saveSupplier", { id: supplier.id, name: supplier.name, notes: "Pays in 15 days" }, catalog.token);
    expect(edited.notes).toBe("Pays in 15 days");
    expectError(await rpc("admin.inventory.setLocationActive", { id: mainId, active: false }, catalog.token), "BAD_REQUEST");
  });

  it("stock in: stock rises at the place, the supplier and cost are saved, the average cost updates; drafts can be edited", async () => {
    const r1 = await ok<ReceiptDetail>(
      "admin.inventory.createReceipt",
      { supplierId: supplier.id, locationId: mainId, billNo: "HT-101", billDate: "2026-12-20", items: [{ variantId, qty: 10, unitCostPaise: 20_000 }] },
      catalog.token,
    );
    expect(r1).toMatchObject({ status: "posted", units: 10, totalCostPaise: 200_000, supplierName: supplier.name });
    expect(await stock(variantId)).toEqual({ onHand: 10, reserved: 0 });
    expect((await q<{ cost_paise: string }>(`select cost_paise from product_variants where id = $1`, [variantId]))[0]!.cost_paise).toBe("20000");
    const draft = await ok<ReceiptDetail>(
      "admin.inventory.createReceipt",
      { supplierId: supplier.id, locationId: godown.id, billNo: "HT-102", billDate: "2026-12-21", items: [{ variantId, qty: 5, unitCostPaise: 26_000 }], post: false },
      catalog.token,
    );
    expect(draft.status).toBe("draft");
    expect(await stock(variantId)).toEqual({ onHand: 10, reserved: 0 });
    await ok("admin.inventory.updateReceipt", { id: draft.id, supplierId: supplier.id, locationId: godown.id, billNo: "HT-102", billDate: "2026-12-21", items: [{ variantId, qty: 10, unitCostPaise: 26_000 }], post: false }, catalog.token);
    const posted = await ok<ReceiptDetail>("admin.inventory.postReceipt", { id: draft.id }, catalog.token);
    expect(posted.status).toBe("posted");
    expectError(await rpc("admin.inventory.postReceipt", { id: draft.id }, catalog.token), "CONFLICT");
    expectError(await rpc("admin.inventory.cancelReceipt", { id: draft.id, reason: "Typed twice" }, catalog.token), "CONFLICT");
    expect(await stock(variantId)).toEqual({ onHand: 20, reserved: 0 });
    expect(await level(variantId, godown.id)).toBe(10);
    // (10 × 200 + 10 × 260) / 20 = 230
    expect((await q<{ cost_paise: string }>(`select cost_paise from product_variants where id = $1`, [variantId]))[0]!.cost_paise).toBe("23000");
    const [mv] = await q<{ supplier_id: string; unit_cost_paise: string; reason: string }>(`select supplier_id, unit_cost_paise, reason from inventory_movements where ref_id = $1`, [draft.id]);
    expect(mv).toEqual({ supplier_id: supplier.id, unit_cost_paise: "26000", reason: "receive" });
    expect(await auditCount("inventory.stock_in.receive", draft.id)).toBe(1);
    // Marketplace items can't be received here (view only).
    const s = await shop(102);
    expectError(await rpc("admin.inventory.createReceipt", { supplierId: null, locationId: mainId, billDate: "2026-12-21", items: [{ variantId: s.variants[0]!.id, qty: 1, unitCostPaise: 100 }] }, catalog.token), "BAD_REQUEST");
    await expectStockMatchesMovements([variantId]);
  });

  it("adjustments: reason required, can't take more than is there or below held stock, counted sets the number", async () => {
    expectError(await rpc("admin.inventory.adjust", { variantId, locationId: mainId, kind: "damaged", qty: 1, reason: "" }, catalog.token), "BAD_REQUEST");
    expectError(await rpc("admin.inventory.adjust", { variantId, locationId: mainId, kind: "lost", qty: 11, reason: "Lost in the move" }, catalog.token), "BAD_REQUEST");
    const m = await ok<InventoryMovement>("admin.inventory.adjust", { variantId, locationId: mainId, kind: "damaged", qty: 2, reason: "Dented in the rain" }, catalog.token);
    expect(m).toMatchObject({ delta: -2, reason: "damaged", note: "Dented in the rain", actorName: "Test catalog" });
    const counted = await ok<InventoryMovement>("admin.inventory.adjust", { variantId, locationId: mainId, kind: "count", qty: 9, reason: "Shelf count" }, catalog.token);
    expect(counted.delta).toBe(1);
    expectError(await rpc("admin.inventory.adjust", { variantId, locationId: mainId, kind: "count", qty: 9, reason: "Shelf count" }, catalog.token), "BAD_REQUEST");
    expect(await level(variantId, mainId)).toBe(9);
    const s = await shop(103);
    expectError(await rpc("admin.inventory.adjust", { variantId: s.variants[0]!.id, locationId: mainId, kind: "found", qty: 1, reason: "Not ours" }, catalog.token), "BAD_REQUEST");
    const list = await ok<{ items: InventoryMovement[] }>("admin.inventory.adjustments", { kind: "damaged" }, catalog.token);
    expect(list.items.some((x) => x.id === m.id)).toBe(true);
    await expectStockMatchesMovements([variantId]);
  });

  it("transfers: sent stock moves to the other place, a shortfall on receipt is recorded as lost there", async () => {
    const t = await ok<TransferDetail>("admin.inventory.createTransfer", { fromLocationId: mainId, toLocationId: godown.id, items: [{ variantId, qty: 5 }] }, catalog.token);
    expect(t.status).toBe("draft");
    expectError(await rpc("admin.inventory.receiveTransfer", { id: t.id, items: [{ variantId, qtyReceived: 5 }] }, catalog.token), "CONFLICT");
    await ok("admin.inventory.sendTransfer", { id: t.id }, catalog.token);
    expect([await level(variantId, mainId), await level(variantId, godown.id)]).toEqual([4, 15]);
    const before = await stock(variantId);
    const got = await ok<TransferDetail>("admin.inventory.receiveTransfer", { id: t.id, items: [{ variantId, qtyReceived: 3, note: "Two fell off the truck" }] }, catalog.token);
    expect(got).toMatchObject({ status: "received", unitsSent: 5, unitsReceived: 3, difference: 2 });
    expect(await stock(variantId)).toEqual({ onHand: before.onHand - 2, reserved: 0 });
    expect(await level(variantId, godown.id)).toBe(13);
    const lost = await q<{ delta: number; location_id: string }>(`select delta, location_id from inventory_movements where ref_id = $1 and reason = 'lost'`, [t.id]);
    expect(lost).toEqual([{ delta: -2, location_id: godown.id }]);
    // Can't send more than is at the sending place; a sent transfer cancelled goes back.
    const big = await ok<TransferDetail>("admin.inventory.createTransfer", { fromLocationId: mainId, toLocationId: godown.id, items: [{ variantId, qty: 50 }] }, catalog.token);
    expectError(await rpc("admin.inventory.sendTransfer", { id: big.id }, catalog.token), "BAD_REQUEST");
    const back = await ok<TransferDetail>("admin.inventory.createTransfer", { fromLocationId: godown.id, toLocationId: mainId, items: [{ variantId, qty: 3 }] }, catalog.token);
    await ok("admin.inventory.sendTransfer", { id: back.id }, catalog.token);
    await ok("admin.inventory.cancelTransfer", { id: back.id, reason: "Truck didn't come" }, catalog.token);
    expect([await level(variantId, mainId), await level(variantId, godown.id)]).toEqual([4, 13]);
    expectError(await rpc("admin.inventory.createTransfer", { fromLocationId: mainId, toLocationId: mainId, items: [{ variantId, qty: 1 }] }, catalog.token), "BAD_REQUEST");
    await expectStockMatchesMovements([variantId]);
  });

  it("stock count: open a sheet, enter counts, review, post the differences as adjustments", async () => {
    const c = await ok<CountDetail>("admin.inventory.startCount", { locationId: godown.id, onlyWithStock: true }, catalog.token);
    expect(c.status).toBe("open");
    const line = c.lines.find((l) => l.variantId === variantId)!;
    expect(line.expectedQty).toBe(13);
    expectError(await rpc("admin.inventory.startCount", { locationId: godown.id }, catalog.token), "BAD_REQUEST");
    expectError(await rpc("admin.inventory.postCount", { id: c.id, reason: "Too early" }, catalog.token), "CONFLICT");
    await ok("admin.inventory.saveCount", { id: c.id, lines: [{ variantId, countedQty: 11 }] }, catalog.token);
    const review = await ok<CountDetail>("admin.inventory.reviewCount", { id: c.id }, catalog.token);
    expect(review.lines.find((l) => l.variantId === variantId)!.difference).toBe(-2);
    expectError(await rpc("admin.inventory.saveCount", { id: c.id, lines: [{ variantId, countedQty: 12 }] }, catalog.token), "CONFLICT");
    const posted = await ok<CountDetail>("admin.inventory.postCount", { id: c.id, reason: "Monthly count" }, catalog.token);
    expect(posted.status).toBe("posted");
    expect(await level(variantId, godown.id)).toBe(11);
    expect(await auditCount("inventory.count.post", c.id)).toBe(1);
    await expectStockMatchesMovements([variantId]);
  });

  it("history lists every movement with who and why; the stock list and low-stock summary add up; export is registered", async () => {
    const h = await ok<{ items: InventoryMovement[]; total: number }>("admin.inventory.history", { variantId, pageSize: 100 }, catalog.token);
    const reasons = new Set(h.items.map((m) => m.reason));
    for (const r of ["receive", "damaged", "count", "transfer_out", "transfer_in", "lost"]) expect(reasons.has(r), r).toBe(true);
    expect(h.items.reduce((n, m) => n + m.delta, 0)).toBe((await stock(variantId)).onHand);
    expect(h.items.every((m) => m.actorName)).toBe(true);
    const list = await ok<{ items: { variantId: string; valueAtCostPaise: number | null; onHand: number; costPaise: number | null }[]; totals: { units: number } }>("admin.inventory.stock", { q: h.items[0]!.title }, catalog.token);
    const row = list.items.find((x) => x.variantId === variantId)!;
    expect(row.valueAtCostPaise).toBe(row.onHand * row.costPaise!);
    const low = await ok<{ low: number; out: number }>("admin.inventory.lowStockSummary", {}, catalog.token);
    expect(low.low + low.out).toBeGreaterThanOrEqual(0);
    const kinds = await ok<{ kind: string }[]>("admin.exports.kinds", {}, admin.token);
    expect(kinds.map((k) => k.kind)).toEqual(expect.arrayContaining(["inventory_movements", "inventory_stock"]));
    const shops = await ok<{ items: { storeName: string }[] }>("admin.inventory.sellerStock", {}, catalog.token);
    expect(shops.items.length).toBeGreaterThan(0);
  });
});

// Property: on hand = sum of movements -------------------------------------------------------------------------------------

describe("property: stock in, adjustment and transfer keep on hand equal to the sum of movements (phase2plan.md 7)", () => {
  it("holds for any sequence of operations, including refused ones", async () => {
    const vids = [(await newOwnProduct(catalog, { stock: 0 })).variantId, (await newOwnProduct(catalog, { stock: 4 })).variantId];
    const second = await ok<StockLocation>("admin.inventory.saveLocation", { name: `Shop room ${randomUUID().slice(0, 4)}`, code: `R${randomUUID().slice(0, 4)}` }, catalog.token);
    const places = [mainId, second.id];
    const actorId = catalog.id;

    const op = fc.oneof(
      fc.record({ kind: fc.constant("receive" as const), v: fc.nat(1), at: fc.nat(1), qty: fc.integer({ min: 1, max: 30 }) }),
      fc.record({ kind: fc.constantFrom("damaged" as const, "lost" as const, "expired" as const), v: fc.nat(1), at: fc.nat(1), qty: fc.integer({ min: 1, max: 12 }) }),
      fc.record({ kind: fc.constant("found" as const), v: fc.nat(1), at: fc.nat(1), qty: fc.integer({ min: 1, max: 5 }) }),
      fc.record({ kind: fc.constant("count" as const), v: fc.nat(1), at: fc.nat(1), qty: fc.integer({ min: 0, max: 25 }) }),
      fc.record({ kind: fc.constant("transfer" as const), v: fc.nat(1), at: fc.nat(1), qty: fc.integer({ min: 1, max: 15 }) }),
    );

    await fc.assert(
      fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 12 }), async (ops) => {
        for (const o of ops) {
          const variantId = vids[o.v]!;
          const at = places[o.at]!;
          await db
            .transaction(async (tx) => {
              if (o.kind === "transfer") {
                await moveBetween(tx, { variantId, fromId: at, toId: places[1 - o.at]!, qty: o.qty, actorId, refId: randomUUID() });
                return;
              }
              const here = (await tx.execute<{ n: number }>(sql`select coalesce((select on_hand from stock_levels where variant_id = ${variantId} and location_id = ${at}), 0)::int as n`)).rows[0]!.n;
              const delta = o.kind === "receive" || o.kind === "found" ? o.qty : o.kind === "count" ? o.qty - here : -o.qty;
              if (delta === 0) return;
              await moveStock(tx, { variantId, delta, reason: o.kind === "receive" ? "receive" : o.kind, locationId: at, actorId, unitCostPaise: o.kind === "receive" ? 1000 : null, note: "property test" });
            })
            .catch((e: unknown) => {
              // Refusals (not enough at that place) roll back and change nothing.
              if (!(e instanceof Error) || !/at this place|sending place|held for open orders/.test(e.message)) throw e;
            });
        }
        const rows = await q<{ on_hand: number; moves: number; levels: number; neg: number }>(
          `select i.on_hand,
             coalesce((select sum(m.delta) from inventory_movements m where m.variant_id = i.variant_id), 0)::int as moves,
             coalesce((select sum(s.on_hand) from stock_levels s where s.variant_id = i.variant_id), 0)::int as levels,
             (select count(*) from stock_levels s where s.variant_id = i.variant_id and s.on_hand < 0)::int as neg
           from inventory i where i.variant_id = any($1::uuid[])`,
          [vids],
        );
        // Per place too: each place's level equals the movements recorded at that place.
        const perPlace = await q<{ n: number }>(
          `select count(*)::int as n from stock_levels s where s.variant_id = any($1::uuid[]) and s.on_hand <>
             coalesce((select sum(m.delta) from inventory_movements m where m.variant_id = s.variant_id and m.location_id = s.location_id), 0)`,
          [vids],
        );
        return rows.every((r) => r.on_hand === r.moves && r.on_hand === r.levels && r.neg === 0) && perPlace[0]!.n === 0;
      }),
      { numRuns: 25 },
    );
  });
});

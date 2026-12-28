import { asSystem, withSellerScope } from "@toumun/db";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PromotionRow, SellerReviewRow, StockRow } from "@toumun/contracts";
import { db } from "../src/db";
import { newCustomer, ok, place, q, shop, type Placed, type Shop } from "./helpers";

/**
 * Row-level security (phase3plan.md section 4, migration 0022, docs/adr/019-row-level-security.md): Postgres
 * itself keeps one shop's rows from another, under the API's own checks.
 */

const SHOP_TABLES = [
  "stores",
  "seller_orders",
  "payouts",
  "payout_holds",
  "seller_payout_accounts",
  "seller_kyc_documents",
  "seller_members",
  "invoices",
  "products",
  "promotions",
  "product_variants",
  "reviews",
  "inventory",
  "order_items",
  "returns",
];

type Count = { n: string };
const count = async (scoped: typeof db, table: string, where = sql``) =>
  Number(
    (await scoped.execute<Count>(sql`select count(*) as n from ${sql.identifier(table)} ${where}`))
      .rows[0]!.n,
  );

describe("row-level security in the database", () => {
  let a: Shop;
  let b: Shop;
  const placed: [string, Placed][] = [];

  beforeAll(async () => {
    [a, b] = await Promise.all([shop(105), shop(106)]);
    // Make sure both shops own an order, so the order tables have rows from each.
    const [x, y] = await Promise.all([newCustomer(), newCustomer()]);
    placed.push([x.token, await place(x, [{ variantId: a.variants[0]!.id, qty: 1 }], "cod")]);
    placed.push([y.token, await place(y, [{ variantId: b.variants[0]!.id, qty: 1 }], "cod")]);
  });

  // Give the stock back, so other test files see the shops as they were.
  afterAll(async () => {
    for (const [token, p] of placed)
      await ok("orders.cancel", { sellerOrderId: p.sellerOrderIds[0], reason: "Changed my mind" }, token);
  });

  it("is enabled and forced on every seller-owned table", async () => {
    const rows = await q<{ relname: string; on: boolean; forced: boolean }>(
      `select relname, relrowsecurity as on, relforcerowsecurity as forced from pg_class
       where relnamespace = 'public'::regnamespace and relname = any($1)`,
      [SHOP_TABLES],
    );
    expect(rows.map((r) => r.relname).sort()).toEqual([...SHOP_TABLES].sort());
    for (const r of rows) expect([r.relname, r.on, r.forced]).toEqual([r.relname, true, true]);
  });

  it("the application role can't skip the policies", async () => {
    const [r] = await q<{ rolbypassrls: boolean; rolsuper: boolean }>(
      `select rolbypassrls, rolsuper from pg_roles where rolname = 'app_rw'`,
    );
    expect(r).toEqual({ rolbypassrls: false, rolsuper: false });
  });

  it.each(SHOP_TABLES)("a shop sees none of another shop's rows in %s", async (table) => {
    await withSellerScope(db, a.sellerId, async (scoped) => {
      const total = await count(db, table);
      const mine = await count(scoped, table);
      expect(mine).toBeLessThanOrEqual(total);
      // Every row the shop can see is its own.
      const ownership: Record<string, ReturnType<typeof sql>> = {
        stores: sql`where seller_id <> ${a.sellerId}`,
        seller_orders: sql`where seller_id <> ${a.sellerId}`,
        payouts: sql`where seller_id <> ${a.sellerId}`,
        payout_holds: sql`where seller_id <> ${a.sellerId}`,
        seller_payout_accounts: sql`where seller_id <> ${a.sellerId}`,
        seller_kyc_documents: sql`where seller_id <> ${a.sellerId}`,
        seller_members: sql`where seller_id <> ${a.sellerId}`,
        invoices: sql`where seller_id <> ${a.sellerId}`,
        products: sql`where store_id <> ${a.storeId}`,
        promotions: sql`where store_id <> ${a.storeId}`,
        product_variants: sql`where product_id not in (select id from products where store_id = ${a.storeId})`,
        reviews: sql`where product_id not in (select id from products where store_id = ${a.storeId})`,
        inventory: sql`where variant_id not in (select v.id from product_variants v join products p on p.id = v.product_id where p.store_id = ${a.storeId})`,
        order_items: sql`where seller_order_id not in (select id from seller_orders where seller_id = ${a.sellerId})`,
        returns: sql`where seller_order_id not in (select id from seller_orders where seller_id = ${a.sellerId})`,
      };
      expect(await count(scoped, table, ownership[table])).toBe(0);
    });
  });

  it("a query that forgets its shop filter still returns only the shop's own rows", async () => {
    await withSellerScope(db, a.sellerId, async (scoped) => {
      const ids = (await scoped.execute<{ id: string }>(sql`select id from products`)).rows;
      expect(ids.length).toBeGreaterThan(0);
      const foreign = await q(`select id from products where id = any($1::uuid[]) and store_id <> $2`, [
        ids.map((r) => r.id),
        a.storeId,
      ]);
      expect(foreign).toEqual([]);
      expect(
        (await scoped.execute(sql`select id from products where store_id = ${b.storeId}`)).rows,
      ).toEqual([]);
    });
  });

  it("another shop's rows can't be changed or deleted, and nothing can be written into another shop", async () => {
    const v = b.variants[0]!;
    const before = await q(`select price_paise from product_variants where id = $1`, [v.id]);
    await withSellerScope(db, a.sellerId, async (scoped) => {
      const upd = await scoped.execute(
        sql`update product_variants set price_paise = 1 where id = ${v.id}`,
      );
      expect(upd.rowCount).toBe(0);
      const del = await scoped.execute(sql`delete from inventory where variant_id = ${v.id}`);
      expect(del.rowCount).toBe(0);
      // Moving one's own product into the other shop is refused by the policy's check.
      const own = a.variants[0]!.productId;
      await expect(
        scoped.transaction((tx) =>
          tx.execute(sql`update products set store_id = ${b.storeId} where id = ${own}`),
        ),
      ).rejects.toMatchObject({ cause: { code: "42501" } });
    });
    expect(await q(`select price_paise from product_variants where id = $1`, [v.id])).toEqual(before);
  });

  it("system steps inside a seller request reach the whole order, then the limits come back", async () => {
    await withSellerScope(db, a.sellerId, (scoped) =>
      scoped.transaction(async (tx) => {
        const all = await asSystem(tx, async () => count(tx as unknown as typeof db, "products"));
        expect(all).toBe(await count(db, "products"));
        const after = await count(tx as unknown as typeof db, "products");
        expect(after).toBeLessThan(all);
      }),
    );
  });

  it("a reused connection carries nothing over from the shop that used it before", async () => {
    // Several rounds so the seller pool hands the same connections to the other shop.
    for (let i = 0; i < 3; i++) {
      await Promise.all(
        [a, b].map((s) =>
          withSellerScope(db, s.sellerId, async (scoped) => {
            const r = await scoped.execute<{ store_id: string }>(sql`select distinct store_id from products`);
            expect(r.rows.map((x) => x.store_id)).toEqual([s.storeId]);
          }),
        ),
      );
    }
    // The main pool still starts every connection trusted.
    const r = await db.execute<{ role: string }>(sql`select current_setting('app.role', true) as role`);
    expect(r.rows[0]!.role).toBe("service");
  });

  it("a connection that doesn't say who it is sees no seller-owned rows at all", async () => {
    const c = await db.$client.connect();
    try {
      await c.query("set role app_rw; set app.role = ''");
      for (const t of SHOP_TABLES) {
        const r = await c.query<Count>(`select count(*) as n from ${t}`);
        expect([t, Number(r.rows[0]!.n)]).toEqual([t, 0]);
      }
    } finally {
      await c.query("reset role; reset app.role");
      c.release();
    }
  });

  it("the audit log can't be changed by the application role", async () => {
    const [p] = await q<{ ok: boolean }>(
      `select has_table_privilege('app_rw', 'audit_logs', 'UPDATE') or has_table_privilege('app_rw', 'audit_logs', 'DELETE') or has_table_privilege('app_rw', 'audit_logs', 'TRUNCATE') as ok`,
    );
    expect(p!.ok).toBe(false);
    const [i] = await q<{ ok: boolean }>(
      `select has_table_privilege('app_rw', 'audit_logs', 'INSERT') as ok`,
    );
    expect(i!.ok).toBe(true);
  });
});

describe("seller pages show only the calling shop (reviews, promotions, reports, stock)", () => {
  let a: Shop;
  let b: Shop;

  beforeAll(async () => {
    [a, b] = await Promise.all([shop(105), shop(106)]);
  });

  it("stock lists hold only the shop's own variants", async () => {
    for (const filter of ["all", "low", "out"] as const) {
      const rows = await ok<StockRow[]>("stock.list", { filter }, a.token);
      const foreign = await q(
        `select v.id from product_variants v join products p on p.id = v.product_id where v.id = any($1::uuid[]) and p.store_id <> $2`,
        [rows.map((r) => r.variantId), a.storeId],
      );
      expect(foreign, filter).toEqual([]);
    }
  });

  it("the stock report and the sales breakdown hold only the shop's own products", async () => {
    const stockRows = await ok<{ productTitle: string; sku: string }[]>("reports.stock", {}, a.token);
    const skus = stockRows.map((r) => r.sku);
    const foreign = await q(
      `select v.sku from product_variants v join products p on p.id = v.product_id where v.sku = any($1) and p.store_id <> $2
       and not exists (select 1 from product_variants v2 join products p2 on p2.id = v2.product_id where v2.sku = v.sku and p2.store_id = $2)`,
      [skus, a.storeId],
    );
    expect(foreign).toEqual([]);
    const breakdown = await ok<{ products: { productId: string }[] }>(
      "reports.breakdown",
      { days: 90 },
      a.token,
    );
    const foreignProducts = await q(`select id from products where id = any($1::uuid[]) and store_id <> $2`, [
      breakdown.products.map((p) => p.productId),
      a.storeId,
    ]);
    expect(foreignProducts).toEqual([]);
  });

  it("the reviews page holds only reviews of the shop's own products", async () => {
    const rows = await ok<SellerReviewRow[]>("reviews.list", {}, a.token);
    const foreign = await q(
      `select r.id from reviews r join products p on p.id = r.product_id where r.id = any($1::uuid[]) and p.store_id <> $2`,
      [rows.map((r) => r.id), a.storeId],
    );
    expect(foreign).toEqual([]);
  });

  it("the promotions page holds only the shop's own promotions", async () => {
    const rows = await ok<PromotionRow[]>("promotions.list", {}, a.token);
    const foreign = await q(`select id from promotions where id = any($1::uuid[]) and store_id <> $2`, [
      rows.map((r) => r.id),
      a.storeId,
    ]);
    expect(foreign).toEqual([]);
    const theirs = await q<{ id: string }>(`select id from promotions where store_id = $1 limit 1`, [
      b.storeId,
    ]);
    if (theirs[0]) {
      const r = await ok<string[]>("promotions.products", { id: theirs[0].id }, a.token).catch(
        (e: Error) => e,
      );
      expect(r instanceof Error || (Array.isArray(r) && r.length === 0)).toBe(true);
    }
  });
});

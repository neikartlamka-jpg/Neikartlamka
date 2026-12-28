import { describe, expect, it } from "vitest";
import type { ProductForEdit } from "@toumun/contracts";
import { db } from "../src/db";
import { applyProductChanges } from "../src/modules/seller/product-edit";
import { expectError, newCustomer, ok, place, q, rpc, shop } from "./helpers";

describe("seller product editing (phase1plan.md 9.10)", () => {
  it("keeps the approved version live while a change to it waits for approval", async () => {
    const s = await shop(104);
    const v = s.variants[0]!;
    const before = await ok<ProductForEdit>("seller.product", { id: v.productId }, s.token);
    expect(before.status).toBe("active");

    const r = await ok<{ status: string; pendingChanges: boolean }>(
      "seller.updateProduct",
      { id: v.productId, title: `${before.title} (new pack)`, categoryId: before.categoryId, description: before.description, imageKeys: before.imageKeys },
      s.token,
    );
    expect(r).toEqual({ status: "active", pendingChanges: true });
    const [live] = await q<{ title: string; status: string }>(`select title, status from products where id = $1`, [v.productId]);
    expect(live).toEqual({ title: before.title, status: "active" });

    const shown = await ok<ProductForEdit>("seller.product", { id: v.productId }, s.token);
    expect(shown.pendingChanges).toBe(true);
    expect(shown.title).toBe(`${before.title} (new pack)`);

    // Approval applies the change.
    const [row] = await q<{ pending_changes: Parameters<typeof applyProductChanges>[2] }>(`select pending_changes from products where id = $1`, [v.productId]);
    await db.transaction((tx) => applyProductChanges(tx, v.productId, row!.pending_changes));
    const [after] = await q<{ title: string; pending_changes: unknown }>(`select title, pending_changes from products where id = $1`, [v.productId]);
    expect(after).toEqual({ title: `${before.title} (new pack)`, pending_changes: null });
  });

  it("refuses photos that belong to another shop's product", async () => {
    const s = await shop(104);
    const other = await shop(105);
    const mine = await ok<ProductForEdit>("seller.product", { id: s.variants[0]!.productId }, s.token);
    const theirs = await ok<ProductForEdit>("seller.product", { id: other.variants[0]!.productId }, other.token);
    const r = await rpc("seller.updateProduct", { id: mine.id, title: mine.title, categoryId: mine.categoryId, description: mine.description, imageKeys: theirs.imageKeys }, s.token);
    expectError(r, "BAD_REQUEST");
  });

  it("can't open or delete another shop's product", async () => {
    const s = await shop(104);
    const other = await shop(105);
    expectError(await rpc("seller.product", { id: other.variants[0]!.productId }, s.token), "NOT_FOUND");
    expectError(await rpc("seller.deleteProduct", { id: other.variants[0]!.productId }, s.token), "NOT_FOUND");
  });

  it("deletes only products that were never ordered", async () => {
    const s = await shop(104);
    const v = s.variants.find((x) => x.available > 0)!;
    const c = await newCustomer();
    await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    expectError(await rpc("seller.deleteProduct", { id: v.productId }, s.token), "BAD_REQUEST");

    const [fresh] = await q<{ id: string }>(
      `insert into products (store_id, category_id, title, slug, status) select store_id, category_id, 'Unsold test item', 'unsold-test-item-' || substr(md5(random()::text), 1, 6), 'pending_review'
       from products where id = $1 returning id`,
      [v.productId],
    );
    expect(await ok("seller.deleteProduct", { id: fresh!.id }, s.token)).toEqual({ deleted: true });
    expectError(await rpc("seller.product", { id: fresh!.id }, s.token), "NOT_FOUND");
  });
});

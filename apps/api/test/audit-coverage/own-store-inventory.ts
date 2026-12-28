import { randomUUID } from "node:crypto";
import { idemKey, newCustomer, ok, q } from "../helpers";
import type { Ctx, Group } from "./framework";

/**
 * Own store and inventory & warehouse (phase2plan.md 4.18, 4.19): a product made here, sold once (accepted, then
 * cancelled so no stock stays held), and a fresh stock place and supplier taken through stock in, adjustment,
 * transfer and count. The demo's main packing place is put back as the default.
 */

const short = () => randomUUID().slice(0, 6);

/** A fresh "uploaded" photo owned by the caller, as /upload/image leaves it. */
async function photo(userId: string): Promise<string> {
  const key = `u/${randomUUID()}`;
  await q(`insert into media (owner_type, owner_id, uploaded_by, storage_key, mime, status) values ('product', null, $1, $2, 'image/webp', 'ready')`, [userId, key]);
  return key;
}

const receipt = (c: Ctx, qty: number) => ({
  supplierId: c.fx.supplierId,
  locationId: c.fx.godownId,
  billNo: `AC-${short()}`,
  billDate: "2026-12-20",
  items: [{ variantId: c.fx.variantId, qty, unitCostPaise: 20_000 }],
  post: false,
});

export const group: Group = {
  name: "own-store-inventory",
  setup: async (c) => {
    c.fx.mainId = (await q<{ id: string }>(`select id from stock_locations where is_default`))[0]!.id;
    c.fx.categoryId = (await q<{ id: string }>(`select id from categories where slug = 'kitchen'`))[0]!.id;
    c.fx.customer = await newCustomer();
    c.fx.productIds = [] as string[];
  },
  steps: [
    // Own-store products ------------------------------------------------------------------------------------------
    {
      path: "admin.ownStore.createProduct",
      input: async (c) => ({
        title: `Audit tiffin box ${short()}`,
        categoryId: c.fx.categoryId,
        brand: "NEIKart Basics",
        description: "Three tier tiffin, food-grade steel.",
        imageKeys: [await photo(c.owner.id)],
        specs: [{ key: "Material", value: "Stainless steel" }],
        variants: [{ size: "3 tier", pricePaise: 49_900, mrpPaise: 59_900, costPaise: 32_000, openingStock: 5 }],
        publish: true,
      }),
      after: async (out: { id: string }, c) => {
        c.fx.productId = out.id;
        c.fx.productIds.push(out.id);
        c.fx.detail = await ok<{ title: string; categoryId: string; imageKeys: string[]; specs: unknown; variants: { id: string }[] }>("admin.ownStore.product", { id: out.id }, c.owner.token);
        c.fx.variantId = c.fx.detail.variants[0].id;
      },
    },
    {
      path: "admin.ownStore.updateProduct",
      input: (c) => ({
        id: c.fx.productId,
        title: `${c.fx.detail.title} (new lid)`,
        categoryId: c.fx.detail.categoryId,
        description: "Now with a leak-proof lid.",
        brand: "NEIKart Basics",
        imageKeys: c.fx.detail.imageKeys,
        specs: c.fx.detail.specs,
      }),
    },
    { path: "admin.ownStore.setStatus", label: "hide", input: (c) => ({ id: c.fx.productId, status: "archived", reason: "Supplier paused it" }) },
    { path: "admin.ownStore.setStatus", label: "restore", input: (c) => ({ id: c.fx.productId, status: "active" }) },
    {
      path: "admin.ownStore.saveVariant",
      input: (c) => ({ productId: c.fx.productId, variant: { size: "4 tier", pricePaise: 59_900, mrpPaise: 69_900, costPaise: 41_000 } }),
      after: (out: { id: string }, c) => {
        c.fx.variant2Id = out.id;
      },
    },
    // No stock and no orders on the new size, so it can go.
    { path: "admin.ownStore.removeVariant", input: (c) => ({ variantId: c.fx.variant2Id }) },
    { path: "admin.ownStore.setLowStockAt", input: (c) => ({ variantId: c.fx.variantId, lowStockAt: 2 }) },
    {
      path: "admin.ownStore.orderAction",
      label: "accept",
      input: async (c) => {
        const cust = c.fx.customer;
        const o = await ok<{ orderId: string }>(
          "checkout.place",
          { lines: [{ variantId: c.fx.variantId, qty: 1 }], paymentMethod: "cod", addressId: cust.addressId, idempotencyKey: idemKey() },
          cust.token,
        );
        c.fx.ownSellerOrderId = (await q<{ id: string }>(`select id from seller_orders where order_id = $1`, [o.orderId]))[0]!.id;
        return { id: c.fx.ownSellerOrderId, action: "accept" };
      },
    },
    // Closes the order out again: the held unit goes back to stock.
    { path: "admin.ownStore.orderAction", label: "cancel", input: (c) => ({ id: c.fx.ownSellerOrderId, action: "cancel", reason: "Customer asked to cancel" }) },

    // Places and suppliers ------------------------------------------------------------------------------------------
    {
      path: "admin.inventory.saveLocation",
      input: () => ({ name: `Audit godown ${short()}`, code: `A${short()}`, address: "Tuibong" }),
      after: (out: { id: string }, c) => {
        c.fx.godownId = out.id;
      },
    },
    {
      path: "admin.inventory.saveSupplier",
      input: () => ({ name: `Audit Traders ${short()}`, phone: "+91 98620 12345", supplies: "Kitchen steel" }),
      after: (out: { id: string }, c) => {
        c.fx.supplierId = out.id;
      },
    },

    // Stock in ----------------------------------------------------------------------------------------------------------
    {
      path: "admin.inventory.createReceipt",
      label: "draft",
      input: (c) => receipt(c, 4),
      after: (out: { id: string }, c) => {
        c.fx.receiptId = out.id;
      },
    },
    { path: "admin.inventory.updateReceipt", input: (c) => ({ id: c.fx.receiptId, ...receipt(c, 6) }) },
    { path: "admin.inventory.postReceipt", input: (c) => ({ id: c.fx.receiptId }) },
    {
      path: "admin.inventory.createReceipt",
      label: "draft to cancel",
      input: (c) => receipt(c, 1),
      after: (out: { id: string }, c) => {
        c.fx.receipt2Id = out.id;
      },
    },
    { path: "admin.inventory.cancelReceipt", input: (c) => ({ id: c.fx.receipt2Id, reason: "Entered twice" }) },

    // Adjustments and transfers -------------------------------------------------------------------------------------
    { path: "admin.inventory.adjust", input: (c) => ({ variantId: c.fx.variantId, locationId: c.fx.mainId, kind: "damaged", qty: 1, reason: "Dented in the rain" }) },
    {
      path: "admin.inventory.createTransfer",
      label: "to send",
      input: (c) => ({ fromLocationId: c.fx.mainId, toLocationId: c.fx.godownId, items: [{ variantId: c.fx.variantId, qty: 1 }] }),
      after: (out: { id: string }, c) => {
        c.fx.transferId = out.id;
      },
    },
    { path: "admin.inventory.sendTransfer", input: (c) => ({ id: c.fx.transferId }) },
    { path: "admin.inventory.receiveTransfer", input: (c) => ({ id: c.fx.transferId, items: [{ variantId: c.fx.variantId, qtyReceived: 1 }] }) },
    {
      path: "admin.inventory.createTransfer",
      label: "to cancel",
      input: (c) => ({ fromLocationId: c.fx.godownId, toLocationId: c.fx.mainId, items: [{ variantId: c.fx.variantId, qty: 1 }] }),
      after: (out: { id: string }, c) => {
        c.fx.transfer2Id = out.id;
      },
    },
    { path: "admin.inventory.cancelTransfer", input: (c) => ({ id: c.fx.transfer2Id, reason: "Not needed" }) },

    // Stock counts --------------------------------------------------------------------------------------------------------
    {
      path: "admin.inventory.startCount",
      label: "to post",
      input: (c) => ({ locationId: c.fx.godownId, onlyWithStock: true }),
      after: (out: { id: string }, c) => {
        c.fx.countId = out.id;
      },
    },
    { path: "admin.inventory.saveCount", input: (c) => ({ id: c.fx.countId, lines: [{ variantId: c.fx.variantId, countedQty: 6 }] }) },
    { path: "admin.inventory.reviewCount", label: "first", input: (c) => ({ id: c.fx.countId }) },
    { path: "admin.inventory.reopenCount", input: (c) => ({ id: c.fx.countId }) },
    { path: "admin.inventory.reviewCount", label: "again", input: (c) => ({ id: c.fx.countId }) },
    { path: "admin.inventory.postCount", input: (c) => ({ id: c.fx.countId, reason: "Monthly count" }) },
    {
      path: "admin.inventory.startCount",
      label: "to cancel",
      input: (c) => ({ locationId: c.fx.godownId }),
      after: (out: { id: string }, c) => {
        c.fx.count2Id = out.id;
      },
    },
    { path: "admin.inventory.cancelCount", input: (c) => ({ id: c.fx.count2Id, reason: "Started by mistake" }) },

    // Packing place, then close the godown --------------------------------------------------------------------------
    { path: "admin.inventory.setDefaultLocation", label: "godown", input: (c) => ({ id: c.fx.godownId }) },
    { path: "admin.inventory.setDefaultLocation", label: "back to the main place", input: (c) => ({ id: c.fx.mainId }) },
    // Empty the godown (a count to zero), then it can be turned off.
    { path: "admin.inventory.adjust", label: "count to zero", input: (c) => ({ variantId: c.fx.variantId, locationId: c.fx.godownId, kind: "count", qty: 0, reason: "Moved out by hand" }) },
    { path: "admin.inventory.setLocationActive", input: (c) => ({ id: c.fx.godownId, active: false }) },
    { path: "admin.inventory.archiveSupplier", input: (c) => ({ id: c.fx.supplierId, archived: true }) },
  ],
  teardown: async (c) => {
    // The main place packs orders again whatever happened above, and the products made here are taken down.
    if (c.fx.mainId) {
      await q(`update stock_locations set is_default = false where is_default and id <> $1`, [c.fx.mainId]);
      await q(`update stock_locations set is_default = true where id = $1`, [c.fx.mainId]);
    }
    if (c.fx.productIds?.length) await q(`update products set status = 'archived' where id = any($1::uuid[]) and status <> 'archived'`, [c.fx.productIds]);
  },
  needsFlow: {},
};

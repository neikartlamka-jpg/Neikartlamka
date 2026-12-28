import { sql } from "drizzle-orm";
import type { StockMovement, StockRow } from "@toumun/contracts";
import { idempotent } from "../../lib/idempotency";
import { badRequest, os, sellerCan } from "../../orpc";

type StockRowDb = {
  variant_id: string;
  product_title: string;
  options: Record<string, string>;
  sku: string;
  image_key: string | null;
  on_hand: number;
  reserved: number;
  low_stock_at: number;
};

const toRow = (r: StockRowDb): StockRow => ({
  variantId: r.variant_id,
  productTitle: r.product_title,
  variantLabel: Object.values(r.options ?? {}).join(" · ") || "Standard",
  sku: r.sku,
  imageKey: r.image_key,
  onHand: r.on_hand,
  reserved: r.reserved,
  available: Math.max(0, r.on_hand - r.reserved),
  lowStockAt: r.low_stock_at,
});

const list = os.stock.list.use(sellerCan("catalog")).handler(async ({ input, context }) => {
  const having =
    input.filter === "low"
      ? sql`and i.on_hand - i.reserved between 1 and i.low_stock_at`
      : input.filter === "out"
        ? sql`and i.on_hand - i.reserved <= 0`
        : sql``;
  const r = await context.db.execute<StockRowDb>(sql`
    select v.id as variant_id, p.title as product_title, v.options, v.sku, i.on_hand, i.reserved, i.low_stock_at,
      (select storage_key from media m where m.owner_type = 'product' and m.owner_id = p.id and m.status = 'ready' order by m.sort limit 1) as image_key
    from product_variants v
    join products p on p.id = v.product_id
    join inventory i on i.variant_id = v.id
    where p.store_id = ${context.storeId} and v.is_active and v.deleted_at is null and p.deleted_at is null ${having}
    order by (i.on_hand - i.reserved) asc, p.title`);
  return r.rows.map(toRow);
});

const update = os.stock.update.use(sellerCan("catalog")).handler(async ({ input, context }) => {
  const { db, storeId, user } = context;
  const owns = await db.execute<{ variant_id: string }>(sql`
    select i.variant_id from inventory i
    join product_variants v on v.id = i.variant_id
    join products p on p.id = v.product_id
    where v.id = ${input.variantId} and p.store_id = ${storeId}`);
  if (!owns.rows[0]) throw badRequest("That product wasn't found in your shop.");
  // With a key (seller app, possibly replayed from its offline queue) the edit is applied once: a replay changes nothing.
  await idempotent(
    db,
    {
      scope: "stock.update",
      userId: user.id,
      key: input.idempotencyKey,
      request: { variantId: input.variantId, onHand: input.onHand },
    },
    async (tx) => {
      const cur = await tx.execute<{ on_hand: number; reserved: number }>(sql`
        select on_hand, reserved from inventory where variant_id = ${input.variantId} for update`);
      const now = cur.rows[0]!;
      if (input.onHand < now.reserved)
        throw badRequest(
          `${now.reserved} are already held for orders, so stock can't go below that.`,
        );
      const delta = input.onHand - now.on_hand;
      await tx.execute(
        sql`update inventory set on_hand = ${input.onHand}, updated_at = now() where variant_id = ${input.variantId}`,
      );
      if (delta !== 0) {
        await tx.execute(sql`
          insert into inventory_movements (variant_id, delta, reason, actor_id) values (${input.variantId}, ${delta}, 'adjust', ${user.id})`);
      }
      return { ok: true as const };
    },
  );
  const r = await db.execute<StockRowDb>(sql`
    select v.id as variant_id, p.title as product_title, v.options, v.sku, i.on_hand, i.reserved, i.low_stock_at,
      (select storage_key from media m where m.owner_type = 'product' and m.owner_id = p.id and m.status = 'ready' order by m.sort limit 1) as image_key
    from product_variants v join products p on p.id = v.product_id join inventory i on i.variant_id = v.id
    where v.id = ${input.variantId}`);
  return toRow(r.rows[0]!);
});

const movements = os.stock.movements
  .use(sellerCan("catalog"))
  .handler(async ({ input, context }) => {
    const owns = await context.db.execute(sql`
    select 1 from product_variants v join products p on p.id = v.product_id where v.id = ${input.variantId} and p.store_id = ${context.storeId}`);
    if (!owns.rows[0]) throw badRequest("That product wasn't found in your shop.");
    const r = await context.db.execute<{
      id: string;
      delta: number;
      reason: string;
      created_at: Date;
    }>(sql`
    select id, delta, reason, created_at from inventory_movements where variant_id = ${input.variantId} order by created_at desc limit 50`);
    const movements: StockMovement[] = r.rows.map((m) => ({
      id: m.id,
      delta: m.delta,
      reason: m.reason,
      onHandAfter: null,
      createdAt: new Date(m.created_at).toISOString(),
    }));
    return movements;
  });

export const stockRouter = { list, update, movements };

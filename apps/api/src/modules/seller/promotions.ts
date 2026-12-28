import { sql } from "drizzle-orm";
import type { PromotionRow } from "@toumun/contracts";
import { badRequest, conflict, notFound, os, sellerCan } from "../../orpc";

type PromoDb = {
  id: string;
  title: string;
  kind: "percent" | "flat";
  value: number;
  product_count: number;
  starts_at: Date;
  ends_at: Date;
  status: PromotionRow["status"];
  reject_reason: string | null;
  units?: number;
  sales?: string;
  discount?: string;
};
const toRow = (r: PromoDb): PromotionRow => ({
  id: r.id,
  title: r.title,
  kind: r.kind,
  value: r.value,
  productCount: Number(r.product_count),
  startsAt: new Date(r.starts_at).toISOString(),
  endsAt: new Date(r.ends_at).toISOString(),
  status: r.status,
  rejectReason: r.reject_reason,
  unitsSold: Number(r.units ?? 0),
  salesPaise: Number(r.sales ?? 0),
  discountPaise: Number(r.discount ?? 0),
});

/**
 * What each offer sold: order lines priced by it (order_items.promotion_id, recorded at checkout), from orders
 * that count as sales (cancelled, rejected and unpaid orders don't). Lines from before the offer id was recorded
 * are matched the old way: its products, ordered while it ran, sold below the shop's normal price.
 */
const SALES = sql`
  left join lateral (
    select coalesce(sum(oi.qty), 0)::int as units, coalesce(sum(oi.line_total_paise), 0) as sales,
      coalesce(sum(oi.unit_price_paise * oi.qty - oi.line_total_paise), 0) as discount
    from order_items oi join seller_orders so on so.id = oi.seller_order_id
    where so.store_id = p.store_id and so.status not in ('payment_pending', 'cancelled', 'rejected')
      and (oi.promotion_id = p.id or (oi.promotion_id is null
        and so.created_at >= p.starts_at and so.created_at < p.ends_at
        and oi.unit_price_paise * oi.qty > oi.line_total_paise
        and oi.product_id in (select pp.product_id from promotion_products pp where pp.promotion_id = p.id)))
  ) s on true`;

const list = os.promotions.list.use(sellerCan("catalog")).handler(async ({ context }) => {
  const r = await context.db.execute<PromoDb>(sql`
    select p.id, p.title, p.kind, p.value, p.starts_at, p.ends_at, p.status, p.reject_reason,
      (select count(*)::int from promotion_products pp where pp.promotion_id = p.id) as product_count,
      s.units, s.sales, s.discount
    from promotions p ${SALES} where p.store_id = ${context.storeId} order by p.created_at desc`);
  return r.rows.map(toRow);
});

const create = os.promotions.create
  .use(sellerCan("catalog"))
  .handler(async ({ input, context }) => {
    const { db, storeId } = context;
    if (new Date(input.endsAt) <= new Date(input.startsAt))
      throw badRequest("The offer must end after it starts.");
    const owned = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from products where store_id = ${storeId} and id = any(${`{${input.productIds.join(",")}}`}::uuid[])`,
    );
    if (owned.rows[0]!.n !== input.productIds.length)
      throw badRequest("One of those products isn't in your shop.");
    const row = await db.transaction(async (tx) => {
      const p = await tx.execute<{ id: string }>(sql`
      insert into promotions (store_id, title, kind, value, starts_at, ends_at, status)
      values (${storeId}, ${input.title}, ${input.kind}, ${input.value}, ${input.startsAt}, ${input.endsAt}, 'pending_review') returning id`);
      const id = p.rows[0]!.id;
      for (const productId of input.productIds)
        await tx.execute(
          sql`insert into promotion_products (promotion_id, product_id) values (${id}, ${productId})`,
        );
      const full = await tx.execute<PromoDb>(sql`
      select p.id, p.title, p.kind, p.value, p.starts_at, p.ends_at, p.status, p.reject_reason, ${input.productIds.length} as product_count
      from promotions p where p.id = ${id}`);
      return full.rows[0]!;
    });
    return toRow(row);
  });

const pause = os.promotions.pause.use(sellerCan("catalog")).handler(async ({ input, context }) => {
  const r = await context.db.execute<PromoDb>(sql`
    update promotions p set status = 'ended'
    where p.id = ${input.id} and p.store_id = ${context.storeId} and p.status in ('pending_review', 'approved')
    returning p.id, p.title, p.kind, p.value, p.starts_at, p.ends_at, p.status, p.reject_reason,
      (select count(*)::int from promotion_products pp where pp.promotion_id = p.id) as product_count`);
  if (!r.rows[0]) throw notFound("Offer");
  const full = await context.db.execute<PromoDb>(sql`
    select p.id, p.title, p.kind, p.value, p.starts_at, p.ends_at, p.status, p.reject_reason, ${r.rows[0].product_count} as product_count,
      s.units, s.sales, s.discount
    from promotions p ${SALES} where p.id = ${input.id}`);
  return toRow(full.rows[0]!);
});

/** Edits an offer that isn't approved yet (waiting, or not approved); it goes back to the review queue. */
const update = os.promotions.update
  .use(sellerCan("catalog"))
  .handler(async ({ input, context }) => {
    const { db, storeId } = context;
    if (new Date(input.endsAt) <= new Date(input.startsAt))
      throw badRequest("The offer must end after it starts.");
    const owned = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from products where store_id = ${storeId} and id = any(${`{${input.productIds.join(",")}}`}::uuid[])`,
    );
    if (owned.rows[0]!.n !== new Set(input.productIds).size)
      throw badRequest("One of those products isn't in your shop.");
    await db.transaction(async (tx) => {
      const cur = await tx.execute<{ status: PromotionRow["status"] }>(sql`
      select status from promotions where id = ${input.id} and store_id = ${storeId} for update`);
      const status = cur.rows[0]?.status;
      if (!status) throw notFound("Offer");
      if (status !== "pending_review" && status !== "rejected")
        throw conflict(
          status === "approved"
            ? "This offer is approved, so it can't be changed. End it and create a new one."
            : "This offer has ended. Create a new one.",
        );
      await tx.execute(sql`
      update promotions set title = ${input.title}, kind = ${input.kind}, value = ${input.value}, starts_at = ${input.startsAt},
        ends_at = ${input.endsAt}, status = 'pending_review', reject_reason = null
      where id = ${input.id}`);
      await tx.execute(sql`delete from promotion_products where promotion_id = ${input.id}`);
      for (const productId of new Set(input.productIds))
        await tx.execute(
          sql`insert into promotion_products (promotion_id, product_id) values (${input.id}, ${productId})`,
        );
    });
    const full = await db.execute<PromoDb>(sql`
    select p.id, p.title, p.kind, p.value, p.starts_at, p.ends_at, p.status, p.reject_reason,
      (select count(*)::int from promotion_products pp where pp.promotion_id = p.id) as product_count, s.units, s.sales, s.discount
    from promotions p ${SALES} where p.id = ${input.id}`);
    return toRow(full.rows[0]!);
  });

const products = os.promotions.products
  .use(sellerCan("catalog"))
  .handler(async ({ input, context }) => {
    const r = await context.db.execute<{ product_id: string }>(sql`
    select pp.product_id from promotion_products pp join promotions p on p.id = pp.promotion_id
    where p.id = ${input.id} and p.store_id = ${context.storeId}`);
    if (!r.rows[0]) {
      const exists = await context.db.execute(
        sql`select 1 from promotions where id = ${input.id} and store_id = ${context.storeId}`,
      );
      if (!exists.rows[0]) throw notFound("Offer");
    }
    return r.rows.map((x) => x.product_id);
  });

export const promotionsRouter = { list, create, update, products, pause };

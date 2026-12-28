import { sql } from "drizzle-orm";
import type { Db } from "../../db";
import { notifyStockAlert } from "../../lib/notify";

/**
 * Worker job: fires back-in-stock and price-drop alerts. Each alert is claimed by setting notified_at in the
 * same statement that finds it (skip locked), so a second run, or two workers at once, never send it twice.
 * Setting the alert again from the product page re-arms it.
 */
export async function sendStockAlerts(db: Db): Promise<{ sent: number }> {
  const r = await db.execute<{
    user_id: string;
    kind: "back_in_stock" | "price_drop";
    target_price_paise: string | null;
    price_paise: string;
    title: string;
    slug: string;
  }>(sql`
    with due as (
      select a.id from stock_alerts a
      join product_variants v on v.id = a.variant_id and v.is_active and v.deleted_at is null
      join products p on p.id = v.product_id and p.status = 'active' and p.deleted_at is null
      join inventory i on i.variant_id = v.id
      where a.notified_at is null and (
        (a.kind = 'back_in_stock' and i.on_hand - i.reserved > 0)
        or (a.kind = 'price_drop' and a.target_price_paise is not null and v.price_paise < a.target_price_paise and i.on_hand - i.reserved > 0))
      order by a.created_at
      limit 200
      for update of a skip locked)
    update stock_alerts a set notified_at = now()
    from due, product_variants v, products p
    where a.id = due.id and v.id = a.variant_id and p.id = v.product_id
    returning a.user_id, a.kind, a.target_price_paise, v.price_paise, p.title, p.slug`);
  for (const a of r.rows) {
    await notifyStockAlert(db, {
      userId: a.user_id,
      kind: a.kind,
      productTitle: a.title,
      productSlug: a.slug,
      pricePaise: Number(a.price_paise),
      oldPricePaise: a.target_price_paise == null ? null : Number(a.target_price_paise),
    });
  }
  return { sent: r.rows.length };
}

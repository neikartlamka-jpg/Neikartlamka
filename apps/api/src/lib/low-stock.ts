import { sql } from "drizzle-orm";
import type { Db } from "../db";
import { deliver } from "./notify";

/** One low-stock note per shop at most this often, so a busy shop isn't nagged on every sale. */
const EVERY_HOURS = 12;

/**
 * Worker job (P7): tells each shop owner which active products are running low (available ≤ the item's
 * low-stock level, but not yet out). One digest per shop every 12 hours, through the ChannelRouter
 * (list, push, email; push waits out quiet hours). Returns how many shops were told.
 */
export async function sendLowStockAlerts(db: Db): Promise<number> {
  const r = await db.execute<{
    owner_user_id: string;
    store_name: string;
    titles: string[];
    n: number;
  }>(sql`
    select se.owner_user_id, st.name as store_name, (array_agg(p.title order by i.on_hand - i.reserved))[1:3] as titles, count(*)::int as n
    from inventory i join product_variants v on v.id = i.variant_id join products p on p.id = v.product_id
    join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id
    where p.status = 'active' and v.is_active and se.status = 'active' and i.on_hand - i.reserved between 1 and i.low_stock_at
      and not exists (
        select 1 from notifications n where n.user_id = se.owner_user_id and n.template_code = 'seller.low_stock' and n.channel = 'inapp'
          and n.created_at > now() - make_interval(hours => ${EVERY_HOURS}))
    group by se.owner_user_id, st.name
    limit 200`);
  for (const s of r.rows) {
    const list = s.titles.join(", ");
    const more = s.n > s.titles.length ? ` and ${s.n - s.titles.length} more` : "";
    await deliver(db, {
      userId: s.owner_user_id,
      kind: "seller_low_stock",
      templateCode: "seller.low_stock",
      title: s.n === 1 ? `Running low: ${s.titles[0]}` : `${s.n} items running low`,
      body: `${s.store_name}: ${list}${more} ${s.n === 1 ? "is" : "are"} nearly out of stock. Restock soon so customers can keep ordering.`,
      href: "/stock?filter=low",
    });
  }
  return r.rows.length;
}

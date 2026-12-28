/**
 * Demo data for the admin delivery screens (phase2plan.md 4.4 and 4.11): 1-hour orders in Lamka town at every stage
 * of the clock (accept, pack, waiting for a rider, at risk, late), two delivered today (minute 52 on time, minute 61
 * late), one courier parcel with an AWB, a rider on duty, and a live zone rule for every zone that has a charge.
 *
 * Safe to run again: while the last batch is under two hours old nothing new is made (unless --fresh); an older batch's open orders are
 * closed as cancelled ("demo data refreshed", appended to the history, which is append-only) and a fresh batch is made.
 * Deadlines are written once at creation and never moved, like real orders.
 * Development only. Run: pnpm --filter @toumun/api delivery:demo
 */
import { sql } from "drizzle-orm";
import { db } from "../src/db";
import { getExpressConfig } from "../src/lib/express-settings";

if (process.env.NODE_ENV === "production") throw new Error("Refusing to write demo data to a production database.");

type Spec = {
  key: string;
  placedMinAgo: number;
  status: "confirmed" | "accepted" | "packed" | "ready_for_pickup" | "out_for_delivery" | "delivered";
  rider: boolean;
  pickedMinAgo?: number;
  deliveredAtMin?: number;
  courier?: { code: string; awb: string };
};

const SPECS: Spec[] = [
  { key: "1", placedMinAgo: 3, status: "confirmed", rider: false },
  { key: "2", placedMinAgo: 18, status: "accepted", rider: false },
  { key: "3", placedMinAgo: 32, status: "packed", rider: false },
  { key: "4", placedMinAgo: 46, status: "ready_for_pickup", rider: true },
  { key: "5", placedMinAgo: 63, status: "out_for_delivery", rider: true, pickedMinAgo: 20 },
  { key: "6", placedMinAgo: 120, status: "delivered", rider: true, pickedMinAgo: 95, deliveredAtMin: 52 },
  { key: "7", placedMinAgo: 150, status: "delivered", rider: true, pickedMinAgo: 115, deliveredAtMin: 61 },
  { key: "8", placedMinAgo: 26 * 60, status: "out_for_delivery", rider: false, pickedMinAgo: 20 * 60, courier: { code: "delhivery", awb: "DL7300418825" } },
];

const PATH: Record<Spec["status"], string[]> = {
  confirmed: ["confirmed"],
  accepted: ["confirmed", "accepted"],
  packed: ["confirmed", "accepted", "packed"],
  ready_for_pickup: ["confirmed", "accepted", "packed", "ready_for_pickup"],
  out_for_delivery: ["confirmed", "accepted", "packed", "ready_for_pickup", "out_for_delivery"],
  delivered: ["confirmed", "accepted", "packed", "ready_for_pickup", "out_for_delivery", "delivered"],
};

/** Demo orders are recognised by their idempotency key; their numbers look like real ones (TB-YYMMDD-XXXX). */
const DEMO = sql`(o.idempotency_key like 'demo-1h-%' or o.order_no like 'TB-DEMO1H-%')`;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const istDate = () => {
  const d = new Date(Date.now() + 5.5 * 3600_000);
  return `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
};
const code = () => Array.from({ length: 4 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join("");
const force = process.argv.includes("--fresh");

async function main() {
  // Zones with a charge price orders through a live zone rule (admin.delivery.saveZone keeps them in step).
  const rules = await db.execute(sql`
    insert into delivery_fee_rules (scope, zone_id, fee_paise, active, valid_from)
    select 'zone', z.id, z.delivery_fee_paise, true, now() from delivery_zones z
    where z.store_id is null and z.active and z.delivery_fee_paise is not null
      and not exists (select 1 from delivery_fee_rules r where r.scope = 'zone' and r.zone_id = z.id and r.active)`);
  console.info(`Zone rules added: ${rules.rowCount ?? 0}`);

  const rider = (await db.execute<{ id: string }>(sql`
    select id from users where ',' || role || ',' like '%,rider,%' and not banned order by created_at limit 1`)).rows[0];
  if (!rider) throw new Error("No rider in this database. Run the main seed first.");
  await db.execute(sql`
    insert into rider_shifts (user_id, on_duty, updated_at) values (${rider.id}, true, now())
    on conflict (user_id) do update set on_duty = true, updated_at = now()`);

  const fresh = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from orders o where ${DEMO} and o.placed_at > now() - interval '2 hours'`);
  if (!force && (fresh.rows[0]?.n ?? 0) > 0) {
    console.info("The demo 1-hour orders are still fresh (under two hours old). Nothing else to do (pass --fresh to replace them).");
    return;
  }

  // Close the open orders of an older batch so the live board only shows the new one.
  const old = await db.execute<{ id: string; status: string }>(sql`
    select so.id, so.status from seller_orders so join orders o on o.id = so.order_id
    where ${DEMO} and so.status not in ('delivered', 'cancelled', 'rejected')`);
  for (const so of old.rows) {
    await db.transaction(async (tx) => {
      await tx.execute(sql`update seller_orders set status = 'cancelled', cancel_reason = 'Demo data refreshed', version = version + 1, updated_at = now() where id = ${so.id}`);
      await tx.execute(sql`update shipments set rider_user_id = null, updated_at = now() where seller_order_id = ${so.id} and delivered_at is null`);
      await tx.execute(sql`insert into order_status_history (seller_order_id, from_status, to_status, actor_type, note)
        values (${so.id}, ${so.status}, 'cancelled', 'system', 'Demo data refreshed')`);
    });
  }

  // A real delivered Lamka order is the template: same customer, address, shop and items.
  const tpl = (await db.execute<{ order_id: string; so_id: string }>(sql`
    select o.id as order_id, so.id as so_id from seller_orders so join orders o on o.id = so.order_id
    join localities l on lower(l.name) = lower(o.address->>'locality') and l.is_express
    where so.status = 'delivered' and not ${DEMO}
      and (select count(*) from seller_orders x where x.order_id = o.id) = 1
    order by o.placed_at desc limit 1`)).rows[0];
  if (!tpl) throw new Error("No delivered Lamka town order to copy. Place and deliver one first.");

  const cfg = await getExpressConfig(db);
  const batch = Date.now().toString(36);
  for (const s of SPECS) {
    let orderNo = `TB-${istDate()}-${code()}`;
    while ((await db.execute(sql`select 1 from orders where order_no = ${orderNo}`)).rows[0]) orderNo = `TB-${istDate()}-${code()}`;
    const idem = `demo-1h-${batch}-${s.key}`;
    const express = !s.courier;
    await db.transaction(async (tx) => {
      const placed = sql`now() - make_interval(mins => ${s.placedMinAgo})`;
      const at = (min: number) => sql`now() - make_interval(mins => ${s.placedMinAgo}) + make_interval(mins => ${min})`;
      const o = (await tx.execute<{ id: string }>(sql`
        insert into orders (order_no, user_id, idempotency_key, address, delivery_point, payment_method, payment_status, subtotal_paise,
          discount_paise, delivery_fee_paise, cod_fee_paise, tax_paise, total_paise, placed_at, created_at, updated_at)
        select ${orderNo}, user_id, ${idem}, address, delivery_point, 'cod',
          ${s.status === "delivered" ? "cod_collected" : "cod_pending"}, subtotal_paise, discount_paise, delivery_fee_paise, cod_fee_paise,
          tax_paise, total_paise, ${placed}, ${placed}, now()
        from orders where id = ${tpl.order_id} returning id`)).rows[0]!;
      const deliveredAt = s.deliveredAtMin != null ? at(s.deliveredAtMin) : sql`null`;
      const so = (await tx.execute<{ id: string }>(sql`
        insert into seller_orders (order_id, sub_order_no, seller_id, store_id, status, subtotal_paise, discount_paise, delivery_fee_paise,
          tax_paise, total_paise, commission_paise, gst_on_commission_paise, tcs_paise, tds_paise, payable_paise, cod_amount_paise,
          accept_by, pack_by, promised_by, delivered_at, delivered_late, delivery_fee_rule_id, created_at, updated_at)
        select ${o.id}, ${`${orderNo}-1`}, seller_id, store_id, ${s.status}, subtotal_paise, discount_paise, delivery_fee_paise, tax_paise,
          total_paise, commission_paise, gst_on_commission_paise, tcs_paise, tds_paise, payable_paise, total_paise,
          ${express ? at(cfg.acceptMinutes) : at(24 * 60)}, ${express ? at(cfg.acceptMinutes + cfg.packMinutes) : sql`null`},
          ${express ? at(60) : sql`null`}, ${deliveredAt}, ${s.deliveredAtMin != null && express ? s.deliveredAtMin > 60 : null},
          delivery_fee_rule_id, ${placed}, now()
        from seller_orders where id = ${tpl.so_id} returning id`)).rows[0]!;
      await tx.execute(sql`
        insert into order_items (seller_order_id, product_id, variant_id, title_snapshot, variant_label, image_key, sku, hsn_code, qty,
          unit_mrp_paise, unit_price_paise, discount_paise, gst_rate_bps, tax_paise, line_total_paise, commission_rule_id, commission_paise,
          category_path, return_window_days, promotion_id)
        select ${so.id}, product_id, variant_id, title_snapshot, variant_label, image_key, sku, hsn_code, qty, unit_mrp_paise,
          unit_price_paise, discount_paise, gst_rate_bps, tax_paise, line_total_paise, commission_rule_id, commission_paise,
          category_path, return_window_days, promotion_id
        from order_items where seller_order_id = ${tpl.so_id}`);
      // History, one step at a time, at plausible minutes.
      const minuteOf: Record<string, number> = {
        confirmed: 0,
        accepted: Math.min(3, s.placedMinAgo),
        packed: Math.min(14, s.placedMinAgo),
        ready_for_pickup: Math.min(19, s.placedMinAgo),
        out_for_delivery: s.pickedMinAgo != null ? s.placedMinAgo - s.pickedMinAgo : s.placedMinAgo,
        delivered: s.deliveredAtMin ?? s.placedMinAgo,
      };
      const actor: Record<string, string> = { confirmed: "system", accepted: "seller", packed: "seller", ready_for_pickup: "seller", out_for_delivery: "rider", delivered: "rider" };
      let from: string | null = null;
      for (const step of PATH[s.status]) {
        await tx.execute(sql`insert into order_status_history (seller_order_id, from_status, to_status, actor_type, actor_id, note, created_at)
          values (${so.id}, ${from}, ${step}, ${s.courier && step !== "confirmed" && step !== "accepted" && step !== "packed" ? "seller" : actor[step]!},
            ${actor[step] === "rider" && !s.courier ? rider.id : null}, ${step === "confirmed" ? "Demo order" : null}, ${at(minuteOf[step]!)})`);
        from = step;
      }
      if (s.courier) {
        await tx.execute(sql`
          insert into shipments (seller_order_id, kind, carrier, awb, courier_name, courier_id, picked_at)
          select ${so.id}, 'forward', 'courier', ${s.courier.awb}, c.name, c.id, ${at(s.placedMinAgo - (s.pickedMinAgo ?? 0))}
          from couriers c where c.code = ${s.courier.code}`);
      } else if (s.rider) {
        await tx.execute(sql`
          insert into shipments (seller_order_id, kind, carrier, rider_user_id, picked_at, delivered_at)
          values (${so.id}, 'forward', 'platform_rider', ${rider.id},
            ${s.pickedMinAgo != null ? at(s.placedMinAgo - s.pickedMinAgo) : sql`null`}, ${deliveredAt})`);
      }
    });
    console.info(`Made ${orderNo} (${s.status}${s.courier ? ", courier" : ""}).`);
  }
}

await main();
process.exit(0);

/**
 * Reference data a fresh database needs before anyone can sell: the Churachandpur pincodes, the Lamka localities and
 * the category tree with its photos. No shops, products or people. Safe in production and safe to run again: rows that already exist
 * are left alone, so changes the owner made in the admin panel (delivery switched on or off, Lamka town localities)
 * are kept.
 *
 *   pnpm --filter @toumun/db reference              (uses MIGRATE_DATABASE_URL, else DATABASE_URL)
 *
 * Delivery starts on only for Lamka (795006) and Churachandpur town (795128), phase4plan.md section 1. Second hand
 * is on at the owner's request (29 Dec); the CA still has to confirm how its invoices are taxed (section 10).
 */
import "dotenv/config";
import { sql } from "drizzle-orm";
import { createDb } from "../index";
import { CATEGORIES, LOCALITIES, PINCODES, type CategorySeed } from "./data";

const SERVICEABLE = new Set(["795006", "795128"]);

const db = createDb(process.env.MIGRATE_DATABASE_URL || process.env.DATABASE_URL);
let pincodes = 0;
let localities = 0;
let categories = 0;

async function category(
  c: CategorySeed,
  parent: { id: string; path: string } | null,
  sort: number,
) {
  const path = parent ? `${parent.path}.${c.slug.replace(/-/g, "_")}` : c.slug.replace(/-/g, "_");
  const inserted = await db.execute<{ id: string }>(sql`
    insert into categories (parent_id, name, slug, path, depth, default_hsn, default_gst_rate_bps, return_window_days,
      requires_legal_metrology, is_second_hand, sort, is_active, image_key)
    values (${parent?.id ?? null}, ${c.name}, ${c.slug}, ${path}::ltree, ${path.split(".").length}, ${c.hsn ?? null},
      ${c.gstBps}, ${c.returnDays}, ${c.legal ?? false}, ${c.isSecondHand ?? false}, ${sort}, true, ${`categories/${c.slug}`})
    on conflict (path) do nothing
    returning id`);
  categories += inserted.rows.length;
  // The category photos (apps/api/.media/categories, copied to the media volume) for rows made before they existed;
  // a photo the owner picked in the admin panel is kept.
  await db.execute(
    sql`update categories set image_key = ${`categories/${c.slug}`} where path = ${path}::ltree and image_key is null`,
  );
  const id =
    inserted.rows[0]?.id ??
    (await db.execute<{ id: string }>(sql`select id from categories where path = ${path}::ltree`))
      .rows[0]!.id;
  for (const [i, child] of (c.children ?? []).entries()) await category(child, { id, path }, i);
}

try {
  await db.transaction(async (tx) => {
    for (const p of PINCODES) {
      const r = await tx.execute(sql`
        insert into pincodes (pincode, locality, district, state_code, state_name, centroid, is_serviceable, cod_allowed)
        values (${p.pincode}, ${p.locality}, 'Churachandpur', 'MN', 'Manipur',
          ST_SetSRID(ST_MakePoint(${p.lng}, ${p.lat}), 4326)::geography, ${SERVICEABLE.has(p.pincode)}, true)
        on conflict (pincode) do nothing`);
      pincodes += r.rowCount ?? 0;
    }
    for (const l of LOCALITIES) {
      const r = await tx.execute(sql`
        insert into localities (name, pincode, point, is_express)
        select ${l.name}, ${l.pincode}, ST_SetSRID(ST_MakePoint(${l.lng}, ${l.lat}), 4326)::geography, ${l.express}
        where not exists (select 1 from localities where name = ${l.name} and pincode = ${l.pincode})`);
      localities += r.rowCount ?? 0;
    }
  });
  for (const [i, c] of CATEGORIES.entries()) await category(c, null, i);
  console.info(
    `Reference data: ${pincodes} pincodes, ${localities} localities, ${categories} categories added.`,
  );
} finally {
  await db.$client.end();
}

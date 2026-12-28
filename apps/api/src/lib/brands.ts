import { sql } from "drizzle-orm";
import { slugify } from "@toumun/utils/text";
import type { Db, Tx } from "../db";

/** Collapses spaces so "  Bajaj   Electricals " and "Bajaj Electricals" are one brand. */
export const cleanBrandName = (name: string) => name.trim().replace(/\s+/g, " ").slice(0, 60);

/**
 * Finds a brand by name (case-insensitive) or creates it. Returns null for an empty name.
 * Safe under concurrency: a racing insert of the same name falls back to the existing row.
 */
export async function ensureBrand(
  db: Db | Tx,
  rawName: string,
): Promise<{ id: string; name: string } | null> {
  const name = cleanBrandName(rawName);
  if (!name) return null;
  const found = await db.execute<{ id: string; name: string }>(
    sql`select id, name from brands where lower(name) = lower(${name}) limit 1`,
  );
  if (found.rows[0]) return found.rows[0];
  const base = slugify(name) || "brand";
  for (let i = 0; i < 20; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    const r = await db.execute<{ id: string; name: string }>(sql`
      insert into brands (name, slug) values (${name}, ${slug})
      on conflict do nothing returning id, name`);
    if (r.rows[0]) return r.rows[0];
    const again = await db.execute<{ id: string; name: string }>(
      sql`select id, name from brands where lower(name) = lower(${name}) limit 1`,
    );
    if (again.rows[0]) return again.rows[0];
  }
  throw new Error(`Could not create a brand slug for ${name}`);
}

/** Sets products.brand_id and keeps the old products.brand text (used by search) in step. */
export async function setProductBrand(
  db: Db | Tx,
  productId: string,
  rawName: string | null | undefined,
) {
  const brand = await ensureBrand(db, rawName ?? "");
  await db.execute(
    sql`update products set brand_id = ${brand?.id ?? null}, brand = ${brand?.name ?? null} where id = ${productId}`,
  );
  return brand;
}

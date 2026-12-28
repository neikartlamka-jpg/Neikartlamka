import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Db, Tx } from "../../db";
import { badRequest, conflict, notFound } from "../../orpc";

type Exec = Db | Tx;

/**
 * Own-store stock moves (phase2plan.md 4.18–4.19). The one place warehouse code changes stock, so every unit has a
 * movement row and `inventory.on_hand` always equals the sum of movements for own-store variants.
 *
 * `inventory.on_hand` is what checkout reserves against; `stock_levels` splits it by location. A database trigger
 * (migration 0016) puts a rise in `toumun.stock_location` (set here per move) and takes a fall from that location
 * first. Transfers move `stock_levels` between locations without changing the total.
 */

export interface PlatformStore {
  sellerId: string;
  storeId: string;
  name: string;
  slug: string;
  isOpen: boolean;
}

/** The platform's own seller and store (sellers.is_platform_owned, seeded as "NEIKart"). */
export async function platformStore(db: Exec): Promise<PlatformStore> {
  const r = await db.execute<{ seller_id: string; store_id: string; name: string; slug: string; is_open: boolean }>(sql`
    select se.id as seller_id, st.id as store_id, st.name, st.slug, st.is_open
    from sellers se join stores st on st.seller_id = se.id and st.deleted_at is null
    where se.is_platform_owned order by se.created_at limit 1`);
  const s = r.rows[0];
  if (!s) throw conflict("The own store isn't set up yet. Ask the developer to run the seed.");
  return { sellerId: s.seller_id, storeId: s.store_id, name: s.name, slug: s.slug, isOpen: s.is_open };
}

/** Throws unless every variant belongs to the own store (marketplace stock is view-only here). */
export async function assertOwnVariants(db: Exec, variantIds: string[]) {
  const ids = [...new Set(variantIds)];
  if (ids.length === 0) return;
  const r = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from product_variants v join products p on p.id = v.product_id
    join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id
    where v.id = any(${`{${ids.join(",")}}`}::uuid[]) and se.is_platform_owned and v.deleted_at is null and p.deleted_at is null`);
  if (r.rows[0]!.n !== ids.length)
    throw badRequest("Only the own store's items can be changed here. Shops manage their own stock in the seller panel.");
}

export async function assertLocation(db: Exec, locationId: string, { active = true } = {}) {
  const r = await db.execute<{ name: string; is_active: boolean }>(
    sql`select name, is_active from stock_locations where id = ${locationId}`,
  );
  const l = r.rows[0];
  if (!l) throw notFound("Stock location");
  if (active && !l.is_active) throw badRequest(`${l.name} is turned off. Turn it on first, or choose another place.`);
  return l.name;
}

export async function defaultLocationId(db: Exec): Promise<string> {
  const r = await db.execute<{ id: string }>(
    sql`select id from stock_locations where is_default and is_active limit 1`,
  );
  if (!r.rows[0]) throw conflict("No packing location is set. Choose one under Inventory → Locations.");
  return r.rows[0].id;
}

/** How many of a variant are at a location now. */
export async function levelAt(db: Exec, variantId: string, locationId: string): Promise<number> {
  const r = await db.execute<{ on_hand: number }>(
    sql`select on_hand from stock_levels where variant_id = ${variantId} and location_id = ${locationId}`,
  );
  return r.rows[0]?.on_hand ?? 0;
}

export type MoveReason =
  | "receive"
  | "damaged"
  | "expired"
  | "lost"
  | "found"
  | "count"
  | "restock"
  | "transfer_out"
  | "transfer_in";

export interface StockMove {
  variantId: string;
  /** Units added (+) or taken away (−) at `locationId`. */
  delta: number;
  reason: MoveReason;
  locationId: string;
  actorId: string;
  supplierId?: string | null;
  unitCostPaise?: number | null;
  note?: string | null;
  refType?: string | null;
  refId?: string | null;
}

/**
 * Changes on hand for one own-store variant at one location and writes the movement. Refuses to take more than is
 * at that location, or to go below what open orders hold. Call inside a transaction.
 */
export async function moveStock(tx: Tx, m: StockMove): Promise<{ movementId: string; onHand: number }> {
  if (!Number.isSafeInteger(m.delta) || m.delta === 0) throw new Error("moveStock: delta must be a non-zero integer");
  const cur = await tx.execute<{ on_hand: number; reserved: number; location_id: string | null; title: string }>(sql`
    select i.on_hand, i.reserved, i.location_id, p.title from inventory i
    join product_variants v on v.id = i.variant_id join products p on p.id = v.product_id
    where i.variant_id = ${m.variantId} for update of i`);
  let row = cur.rows[0];
  if (!row) {
    // A variant without an inventory row yet: the trigger gives own-store rows the packing location.
    await tx.execute(sql`insert into inventory (variant_id, on_hand, reserved) values (${m.variantId}, 0, 0) on conflict do nothing`);
    const again = await tx.execute<{ on_hand: number; reserved: number; location_id: string | null; title: string }>(sql`
      select i.on_hand, i.reserved, i.location_id, p.title from inventory i
      join product_variants v on v.id = i.variant_id join products p on p.id = v.product_id
      where i.variant_id = ${m.variantId} for update of i`);
    row = again.rows[0]!;
  }
  if (row.location_id === null) {
    // Older own-store rows made before locations existed: pack from the default place (the trigger books what's there).
    await tx.execute(sql`select set_config('toumun.stock_location', '', true)`);
    await tx.execute(sql`update inventory set location_id = ${await defaultLocationId(tx)} where variant_id = ${m.variantId}`);
  }
  if (m.delta < 0) {
    const here = await levelAt(tx, m.variantId, m.locationId);
    if (here < -m.delta)
      throw badRequest(`Only ${here} of “${row.title}” ${here === 1 ? "is" : "are"} at this place. You can't take away ${-m.delta}.`);
    if (row.on_hand + m.delta < row.reserved)
      throw badRequest(
        `${row.reserved} of “${row.title}” ${row.reserved === 1 ? "is" : "are"} held for open orders. Stock can't go below ${row.reserved} until they are packed or cancelled.`,
      );
  }
  await tx.execute(sql`select set_config('toumun.stock_location', ${m.locationId}, true)`);
  const up = await tx.execute<{ on_hand: number }>(sql`
    update inventory set on_hand = on_hand + ${m.delta}, updated_at = now() where variant_id = ${m.variantId} returning on_hand`);
  await tx.execute(sql`select set_config('toumun.stock_location', '', true)`);
  const mv = await tx.execute<{ id: string }>(sql`
    insert into inventory_movements (variant_id, delta, reason, ref_type, ref_id, actor_id, location_id, supplier_id, unit_cost_paise, note)
    values (${m.variantId}, ${m.delta}, ${m.reason}, ${m.refType ?? null}, ${m.refId ?? null}, ${m.actorId}, ${m.locationId},
      ${m.supplierId ?? null}, ${m.unitCostPaise ?? null}, ${m.note ?? null})
    returning id`);
  return { movementId: mv.rows[0]!.id, onHand: up.rows[0]!.on_hand };
}

/**
 * Moves units between two locations (total on hand unchanged) and writes transfer_out / transfer_in movements.
 * Refuses to move more than is at the sending place.
 */
export async function moveBetween(
  tx: Tx,
  m: { variantId: string; fromId: string; toId: string; qty: number; actorId: string; refId: string; note?: string | null },
) {
  const r = await tx.execute<{ on_hand: number; title: string }>(sql`
    select coalesce(sl.on_hand, 0) as on_hand, p.title from product_variants v join products p on p.id = v.product_id
    left join stock_levels sl on sl.variant_id = v.id and sl.location_id = ${m.fromId}
    where v.id = ${m.variantId} for update of v`);
  const have = r.rows[0]?.on_hand ?? 0;
  if (have < m.qty)
    throw badRequest(`Only ${have} of “${r.rows[0]?.title ?? "this item"}” ${have === 1 ? "is" : "are"} at the sending place. Change the quantity.`);
  await tx.execute(sql`
    update stock_levels set on_hand = on_hand - ${m.qty}, updated_at = now() where variant_id = ${m.variantId} and location_id = ${m.fromId}`);
  await tx.execute(sql`
    insert into stock_levels (variant_id, location_id, on_hand) values (${m.variantId}, ${m.toId}, ${m.qty})
    on conflict (variant_id, location_id) do update set on_hand = stock_levels.on_hand + excluded.on_hand, updated_at = now()`);
  await tx.execute(sql`
    insert into inventory_movements (variant_id, delta, reason, ref_type, ref_id, actor_id, location_id, note) values
      (${m.variantId}, ${-m.qty}, 'transfer_out', 'stock_transfer', ${m.refId}, ${m.actorId}, ${m.fromId}, ${m.note ?? null}),
      (${m.variantId}, ${m.qty}, 'transfer_in', 'stock_transfer', ${m.refId}, ${m.actorId}, ${m.toId}, ${m.note ?? null})`);
}

/**
 * Weighted average cost after receiving `qty` at `unitCost`: what the units on the shelf cost on average.
 * Unknown (null) old cost or nothing on the shelf → the new unit cost.
 */
export function averageCost(oldCost: number | null, onHandBefore: number, qty: number, unitCost: number): number {
  if (oldCost === null || onHandBefore <= 0) return unitCost;
  return Math.round((oldCost * onHandBefore + unitCost * qty) / (onHandBefore + qty));
}

/** "SI-261225-7F3A": readable numbers for stock-ins, transfers and counts (unique by constraint; retried on clash). */
export function docNo(prefix: "SI" | "TR" | "SC", at = new Date()): string {
  const ist = new Date(at.getTime() + 330 * 60_000);
  const d = ist.toISOString().slice(2, 10).replaceAll("-", "");
  return `${prefix}-${d}-${randomBytes(2).toString("hex").toUpperCase()}`;
}

/** Margin as a share of the price (0.25 = 25%), rounded to 4 places. Null without a cost. */
export const marginPct = (price: number, cost: number | null) =>
  cost === null || price <= 0 ? null : Math.round(((price - cost) / price) * 10_000) / 10_000;

export const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
export const variantLabel = (options: Record<string, string> | null | undefined) =>
  Object.values(options ?? {}).filter(Boolean).join(" · ") || "Standard";
export const likeOf = (q: string) => `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;

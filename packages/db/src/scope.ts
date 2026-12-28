import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type pg from "pg";
import * as schema from "./schema/index";
import type { Database } from "./index";

/**
 * Row-level security (docs/adr/019-row-level-security.md, migration 0022).
 *
 * Every pooled connection starts as `app.role = service` (set in createDb), which the policies treat as trusted:
 * customer, admin, worker and system code keep their own checks in the service layer. A seller request runs on a
 * connection of its own, switched to the non-bypassing `app_rw` role with `app.role = seller` and
 * `app.seller_id`, so Postgres itself hides every other shop's rows even if a query forgets its filter.
 * A connection with no app.role (a stray psql session, a new tool) sees no seller-owned rows at all.
 */
export const RLS_ROLE = "app_rw";

/**
 * Seller requests hold their connection for the whole request, and some shared helpers open one of their own from
 * the main pool meanwhile. Separate pools mean a busy moment can never leave every connection waiting on another.
 */
const scopePools = new WeakMap<object, pg.Pool>();
function scopePool(db: Database): pg.Pool {
  const main = db.$client as pg.Pool;
  let pool = scopePools.get(main);
  if (!pool) {
    const Pool = main.constructor as typeof pg.Pool;
    pool = new Pool({ ...main.options, max: Number(process.env.DB_SELLER_POOL_MAX) || 10 });
    scopePools.set(main, pool);
  }
  return pool;
}

/** Closes the seller pool (tests and scripts that end the main pool). */
export async function endScopePool(db: Database): Promise<void> {
  const pool = scopePools.get(db.$client as object);
  scopePools.delete(db.$client as object);
  await pool?.end();
}

/**
 * Runs `run` with a database handle limited to one shop's rows. The connection is reset (role and settings) before
 * it goes back to the pool; if the reset fails the connection is thrown away instead of being reused.
 */
export async function withSellerScope<T>(
  db: Database,
  sellerId: string,
  run: (scoped: Database) => T | PromiseLike<T>,
): Promise<T> {
  const client = await scopePool(db).connect();
  let broken: Error | undefined;
  try {
    await client.query(
      `select set_config('app.role', 'seller', false), set_config('app.seller_id', $1, false)`,
      [sellerId],
    );
    // nosemgrep: neikart-no-raw-sql-building -- RLS_ROLE is a constant
    await client.query(`set role ${RLS_ROLE}`);
    const scoped = drizzle({ client, schema, casing: "snake_case" }) as unknown as Database;
    return await run(scoped);
  } finally {
    try {
      await client.query(`reset role; reset app.seller_id; reset app.role`);
    } catch (e) {
      broken = e instanceof Error ? e : new Error(String(e));
    }
    client.release(broken ?? false);
  }
}

/** Anything with drizzle's `execute`: a db handle or a transaction. */
type Exec = { execute: Database["execute"] };

/**
 * System steps inside a seller request (the order state machine, money entries for the whole order): trusted for
 * the rest of the current transaction only, then back to the seller's limits. Call it only inside a transaction,
 * after the seller's ownership of the row was checked.
 */
export async function asSystem<T>(tx: Exec, run: () => Promise<T>): Promise<T> {
  const r = await tx.execute<{ role: string | null }>(
    sql`select current_setting('app.role', true) as role`,
  );
  const was = r.rows[0]?.role ?? "";
  if (was !== "seller") return run();
  await tx.execute(sql`select set_config('app.role', 'service', true)`);
  // On an error the transaction is rolled back (and the setting with it), so it is put back only on success.
  const out = await run();
  await tx.execute(sql`select set_config('app.role', 'seller', true)`);
  return out;
}

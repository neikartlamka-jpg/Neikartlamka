/**
 * Test accounts (users.is_test_user, set from admin → Customers → a customer → "Mark as test account") are kept out of reports,
 * sales numbers, sale alerts and broadcasts (phase2plan.md 4.6). Every report query that counts orders or customers
 * adds one of these where-clauses, so a staff member's test orders never show up as real sales.
 *
 *   import { notTestOrder, notTestUser } from "../../lib/test-users";
 *   sql`select count(*) from orders o where o.placed_at >= ${from} and ${notTestOrder("o")}`
 *   sql`select count(*) from users u where u.created_at >= ${from} and ${notTestUser("u")}`
 *
 * The alias is the table alias in the query (a plain identifier). Missing users (erased, user_id null) count as real.
 */
import { sql, type SQL } from "drizzle-orm";

const IDENT = /^[a-z_][a-z0-9_]*$/;

function ident(alias: string): SQL {
  if (!IDENT.test(alias)) throw new Error(`Bad table alias "${alias}"`);
  return sql.raw(alias);
}

/** `users` row alias → true when the account is a real customer (not a test account). */
export const notTestUser = (alias = "u"): SQL => sql`not coalesce(${ident(alias)}.is_test_user, false)`;

/** Any table with a `user_id` (orders, returns, reviews…) → true when it doesn't belong to a test account. */
export const notTestOrder = (alias = "o", column = "user_id"): SQL => {
  if (!IDENT.test(column)) throw new Error(`Bad column "${column}"`);
  return sql`not exists (select 1 from users tu where tu.id = ${ident(alias)}.${sql.raw(column)} and tu.is_test_user)`;
};

/** Seller orders (alias of seller_orders) placed by a test account are skipped too. */
export const notTestSellerOrder = (alias = "so"): SQL =>
  sql`not exists (select 1 from orders tor join users tu on tu.id = tor.user_id where tor.id = ${ident(alias)}.order_id and tu.is_test_user)`;

/**
 * Sellers (alias of sellers) whose owner is a test account — the shops e2e runs apply with — are left out of the
 * approval queues and their counts, so they never look like real work waiting.
 */
export const notTestSeller = (alias = "se"): SQL =>
  sql`not exists (select 1 from users tu where tu.id = ${ident(alias)}.owner_user_id and tu.is_test_user)`;

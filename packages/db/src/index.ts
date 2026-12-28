import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index";

export * as schema from "./schema/index";
export * from "./geo";
export { asSystem, endScopePool, RLS_ROLE, withSellerScope } from "./scope";

export type Database = ReturnType<typeof createDb>;

export function createDb(url = process.env.DATABASE_URL) {
  if (!url) throw new Error("DATABASE_URL is not set");
  // Every connection starts trusted for row-level security (src/scope.ts); seller requests narrow their own.
  const pool = new pg.Pool({
    connectionString: url,
    max: 10,
    idleTimeoutMillis: 30_000,
    options: "-c app.role=service",
  });
  return drizzle({ client: pool, schema, casing: "snake_case" });
}

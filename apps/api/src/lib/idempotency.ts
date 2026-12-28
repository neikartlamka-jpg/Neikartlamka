import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { ORPCError } from "@orpc/server";
import type { Db, Tx } from "../db";

export const requestHash = (request: unknown): string => createHash("sha256").update(JSON.stringify(request)).digest("hex");

/**
 * Runs `run` at most once per (scope, user, key), using the idempotency_keys table.
 *
 * The key row is inserted in the same transaction as the work, so:
 *  - a replay after success gets the stored answer and changes nothing;
 *  - two copies racing each other: the second waits on the first's row, then reads its answer;
 *  - a failure rolls the key back too, so the action can be tried again with the same key.
 * Reusing a key for a different request is refused. Without a key, `run` simply runs in a transaction.
 */
export async function idempotent<T>(
  db: Db,
  opts: { scope: string; userId: string; key: string | undefined; request: unknown },
  run: (tx: Tx) => Promise<T>,
): Promise<T> {
  if (!opts.key) return db.transaction(run);
  const key = `${opts.scope}:${opts.userId}:${opts.key}`;
  const hash = requestHash(opts.request);
  return db.transaction(async (tx) => {
    const fresh = await tx.execute(sql`
      insert into idempotency_keys (key, user_id, request_hash) values (${key}, ${opts.userId}, ${hash})
      on conflict (key) do nothing returning key`);
    if (!fresh.rows[0]) {
      const prev = await tx.execute<{ request_hash: string; response: T | null }>(sql`select request_hash, response from idempotency_keys where key = ${key}`);
      const row = prev.rows[0];
      if (!row || row.request_hash !== hash) throw new ORPCError("CONFLICT", { message: "This action was already sent with different details." });
      if (row.response === null) throw new ORPCError("CONFLICT", { message: "This action is still being saved. Try again in a moment." });
      return row.response;
    }
    const out = await run(tx);
    await tx.execute(sql`update idempotency_keys set response = ${JSON.stringify(out ?? null)}::jsonb where key = ${key}`);
    return out;
  });
}

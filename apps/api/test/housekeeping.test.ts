import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "../src/db";
import { purgeIdempotencyKeys } from "../src/lib/housekeeping";
import { q } from "./helpers";

describe("idempotency key housekeeping", () => {
  it("drops request keys after 24 hours and system markers after 7 days, and keeps newer ones", async () => {
    const tag = randomUUID();
    const user = randomUUID();
    const rows: [string, string | null, string][] = [
      [`t:${tag}:req-old`, user, "25 hours"],
      [`t:${tag}:req-new`, user, "23 hours"],
      [`t:${tag}:sys-old`, null, "8 days"],
      [`t:${tag}:sys-new`, null, "2 days"],
    ];
    for (const [key, uid, age] of rows)
      await q(
        `insert into idempotency_keys (key, user_id, request_hash, created_at) values ($1, $2, 'x', now() - $3::interval)`,
        [key, uid, age],
      );
    expect(await purgeIdempotencyKeys(db)).toBeGreaterThanOrEqual(2);
    const left = await q<{ key: string }>(`select key from idempotency_keys where key like $1 order by key`, [`t:${tag}:%`]);
    expect(left.map((r) => r.key)).toEqual([`t:${tag}:req-new`, `t:${tag}:sys-new`]);
  });
});

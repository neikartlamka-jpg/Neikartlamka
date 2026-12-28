import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PoolClient } from "pg";
import { db } from "../src/db";
import { q } from "./helpers";

/**
 * Database guards from phase1plan.md section 4 (gaps P13, migration 0014, docs/adr/013-database-guards.md):
 * money and history tables refuse UPDATE/DELETE/TRUNCATE, and every journal entry must balance at commit.
 * Each case runs in its own transaction and is rolled back, so the shared ledger stays exact for later files.
 */

let c: PoolClient;
let accounts: string[];

beforeAll(async () => {
  c = await db.$client.connect();
  accounts = (await q<{ id: string }>(`select id from ledger_accounts order by code limit 2`)).map(
    (r) => r.id,
  );
  expect(accounts).toHaveLength(2);
});
afterAll(() => c.release());

/** Runs `fn` in a transaction that is always rolled back; returns the Postgres error code, or null. */
async function attempt(fn: () => Promise<unknown>): Promise<string | null> {
  await c.query("begin");
  try {
    await fn();
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? "unknown";
  } finally {
    await c.query("rollback");
  }
}

const entry = async () =>
  (
    await c.query<{ id: string }>(
      `insert into journal_entries (kind, ref_type, ref_id, idempotency_key) values ('adjustment', 'test', uuidv7(), 'guard-' || uuidv7()) returning id`,
    )
  ).rows[0]!.id;
const line = (entryId: string, account: string, debit: number, credit: number) =>
  c.query(
    `insert into ledger_lines (entry_id, account_id, debit_paise, credit_paise) values ($1, $2, $3, $4)`,
    [entryId, account, debit, credit],
  );

describe("append-only tables", () => {
  it.each([
    "audit_logs",
    "journal_entries",
    "ledger_lines",
    "order_status_history",
    "inventory_movements",
    "price_history",
  ])("%s refuses UPDATE, DELETE and TRUNCATE", async (table) => {
    const trig = await q<{ tgname: string }>(
      `select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal order by tgname`,
      [table],
    );
    expect(trig.map((t) => t.tgname)).toEqual(
      expect.arrayContaining([`${table}_append_only`, `${table}_no_truncate`]),
    );
    expect(await attempt(() => c.query(`truncate ${table} cascade`))).toBe("23001");
  });

  it("an audit row can be written but never changed or removed", async () => {
    const [row] = await q<{ id: string }>(
      `insert into audit_logs (actor_role, action, entity_type, entity_id) values ('system', 'test.append_only', 'test', 'p13') returning id`,
    );
    expect(
      await attempt(() =>
        c.query(`update audit_logs set reason = 'edited' where id = $1`, [row!.id]),
      ),
    ).toBe("23001");
    expect(await attempt(() => c.query(`delete from audit_logs where id = $1`, [row!.id]))).toBe(
      "23001",
    );
    expect(
      (await q(`select 1 from audit_logs where id = $1 and reason is null`, [row!.id])).length,
    ).toBe(1);
  });

  it("posted ledger lines and entries can't be edited", async () => {
    const posted = async () => {
      const e = await entry();
      await line(e, accounts[0]!, 700, 0);
      await line(e, accounts[1]!, 0, 700);
      return e;
    };
    expect(
      await attempt(async () =>
        c.query(`update ledger_lines set debit_paise = debit_paise + 1 where entry_id = $1`, [
          await posted(),
        ]),
      ),
    ).toBe("23001");
    expect(
      await attempt(async () =>
        c.query(`delete from journal_entries where id = $1`, [await posted()]),
      ),
    ).toBe("23001");
  });
});

describe("balanced journal entries (deferred to commit)", () => {
  it("accepts an entry whose debits equal its credits", async () => {
    const code = await attempt(async () => {
      const e = await entry();
      await line(e, accounts[0]!, 500, 0);
      await line(e, accounts[1]!, 0, 500);
      await c.query("set constraints all immediate");
    });
    expect(code).toBeNull();
  });

  it("refuses an unbalanced entry at commit, even though each line went in", async () => {
    const code = await attempt(async () => {
      const e = await entry();
      await line(e, accounts[0]!, 500, 0);
      await line(e, accounts[1]!, 0, 499);
      await c.query("commit");
    });
    expect(code).toBe("23514");
  });

  it("refuses an entry with no lines", async () => {
    expect(
      await attempt(async () => {
        await entry();
        await c.query("set constraints all immediate");
      }),
    ).toBe("23514");
  });
});

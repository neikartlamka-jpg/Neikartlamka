import { sql } from "drizzle-orm";
import type { Tx } from "../db";

export interface JournalLine {
  account: string;
  sellerId?: string;
  debit?: number;
  credit?: number;
}

/**
 * Posts one balanced double-entry journal entry. Idempotent on `idempotencyKey`:
 * posting the same key twice is a no-op, so retries and duplicate webhooks are safe.
 */
export async function postJournal(
  tx: Tx,
  entry: { kind: "capture" | "cod_collect" | "commission" | "refund" | "payout" | "adjustment"; refType: string; refId: string; idempotencyKey: string; memo?: string; lines: JournalLine[] },
): Promise<boolean> {
  const lines = entry.lines.filter((l) => (l.debit ?? 0) > 0 || (l.credit ?? 0) > 0);
  const debit = lines.reduce((n, l) => n + (l.debit ?? 0), 0);
  const credit = lines.reduce((n, l) => n + (l.credit ?? 0), 0);
  if (debit !== credit) throw new Error(`Unbalanced journal ${entry.idempotencyKey}: debit ${debit} ≠ credit ${credit}`);
  if (debit === 0) return false;

  const inserted = await tx.execute<{ id: string }>(sql`
    insert into journal_entries (kind, ref_type, ref_id, idempotency_key, memo)
    values (${entry.kind}, ${entry.refType}, ${entry.refId}, ${entry.idempotencyKey}, ${entry.memo ?? null})
    on conflict (idempotency_key) do nothing returning id`);
  const entryId = inserted.rows[0]?.id;
  if (!entryId) return false;

  for (const l of lines) {
    const type = l.account.startsWith("seller_payable") || ["gst_output", "payment_fee_gst", "tcs_payable", "tds_payable", "customer_refunds"].includes(l.account) ? "liability" : l.account.endsWith("_revenue") ? "revenue" : l.account.endsWith("_expense") ? "expense" : "asset";
    const acct = await tx.execute<{ id: string }>(sql`
      insert into ledger_accounts (code, type, seller_id) values (${l.account}, ${type}, ${l.sellerId ?? null})
      on conflict (code) do update set code = excluded.code returning id`);
    const accountId = acct.rows[0]!.id;
    const d = l.debit ?? 0;
    const c = l.credit ?? 0;
    await tx.execute(sql`insert into ledger_lines (entry_id, account_id, debit_paise, credit_paise) values (${entryId}, ${accountId}, ${d}, ${c})`);
    // Assets and expenses grow with debits; liabilities and revenue with credits.
    const delta = type === "asset" || type === "expense" ? d - c : c - d;
    await tx.execute(sql`update ledger_accounts set balance_paise = balance_paise + ${delta} where id = ${accountId}`);
  }
  return true;
}

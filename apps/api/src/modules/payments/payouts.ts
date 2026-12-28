import { sql } from "drizzle-orm";
import type { Db } from "../../db";
import { cashfreePayoutsEnabled, createBeneficiary, verifyBankAccount } from "../../lib/cashfree";

/** Name-match results Cashfree reports that are good enough to mark an account verified without an admin. */
const GOOD_MATCH = new Set(["DIRECT_MATCH", "GOOD_PARTIAL_MATCH", "MODERATE_PARTIAL_MATCH"]);

/**
 * After a seller saves a payout account: with Cashfree Payouts keys, check a bank account in real time
 * (account + IFSC valid, name at the bank) and register it as a Cashfree beneficiary for transfers.
 * The full account number is only passed through here, never stored (we keep the last 4 digits).
 * Best effort: on any failure the account simply stays unverified for an admin to check, as without keys.
 */
export async function registerPayoutAccount(
  db: Db,
  sellerId: string,
  input:
    | { method: "bank"; holderName: string; accountNumber: string; ifsc: string }
    | { method: "upi"; holderName: string; upiId: string },
): Promise<void> {
  if (!cashfreePayoutsEnabled) return;
  const r = await db.execute<{ id: string }>(sql`
    select id from seller_payout_accounts where seller_id = ${sellerId} and is_primary and verified_at is null order by created_at desc limit 1`);
  const account = r.rows[0];
  if (!account) return;
  let verifiedName: string | null = null;
  let verified = false;
  if (input.method === "bank") {
    const check = await verifyBankAccount({
      accountNumber: input.accountNumber,
      ifsc: input.ifsc,
      name: input.holderName,
    });
    if (check.account_status !== "VALID") {
      console.warn(`payout account ${account.id}: bank check ${check.account_status_code}`);
      return;
    }
    verifiedName = check.name_at_bank;
    verified = GOOD_MATCH.has(check.name_match_result ?? "");
  }
  const ben = await createBeneficiary({
    beneficiaryId: `seller_${account.id.replaceAll("-", "")}`,
    name: verifiedName ?? input.holderName,
    ...(input.method === "bank"
      ? { bank: { accountNumber: input.accountNumber, ifsc: input.ifsc } }
      : { vpa: input.upiId }),
  });
  await db.execute(sql`
    update seller_payout_accounts set provider_fund_account_id = ${ben.beneficiary_id}, verified_name = ${verifiedName},
      verified_at = ${verified ? new Date() : null}
    where id = ${account.id}`);
}

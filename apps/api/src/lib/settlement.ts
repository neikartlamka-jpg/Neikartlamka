import { randomBytes } from "node:crypto";
import { env } from "../env";
import {
  cashfreeMode,
  cashfreePayoutsEnabled,
  CashfreeError,
  createTransfer,
  getTransfer,
  type Transfer,
} from "./cashfree";

/**
 * How seller payouts leave NEIKart (phase2plan.md 4.8, plan.md §2). One interface, three ways:
 *  - `cashfree_payouts`: a Cashfree Payouts transfer to the seller's registered beneficiary (sandbox or live keys);
 *  - `bank_file`: finance uploads a CSV to the bank's bulk-payment page and types each bank reference (UTR) back in;
 *  - `simulator`: test mode for development and demos. No money moves; a fake reference is recorded.
 * A provider never touches the database: the payout module claims the payout, calls `send`, then records the
 * result (and the ledger entry) in its own transaction.
 */
export type SettlementProviderName = "cashfree_payouts" | "bank_file" | "simulator";

export interface PayoutToSend {
  payoutId: string;
  runNo: string;
  amountPaise: number;
  shopName: string;
  /** Cashfree beneficiary id (seller_payout_accounts.provider_fund_account_id). */
  beneficiaryId: string | null;
}

export type SendResult =
  | { status: "paid"; utr: string; providerRef: string }
  | { status: "processing"; providerRef: string }
  | { status: "failed"; providerRef: string | null; reason: string };

export interface SettlementProvider {
  name: SettlementProviderName;
  send(p: PayoutToSend): Promise<SendResult>;
  /** For transfers still in progress. Null: this provider has nothing to check (bank file: staff record the UTR). */
  check(providerRef: string): Promise<SendResult | null>;
}

/** Cashfree transfer ids: letters, digits and `_`, up to 40. The payout id is unique, so it is also the idempotency key. */
export const transferIdFor = (payoutId: string) => `po_${payoutId.replaceAll("-", "")}`.slice(0, 40);

function fromTransfer(t: Transfer, ref: string): SendResult {
  if (t.status === "SUCCESS") return { status: "paid", utr: t.transfer_utr || ref, providerRef: ref };
  if (t.status === "FAILED" || t.status === "REJECTED" || t.status === "REVERSED")
    return { status: "failed", providerRef: ref, reason: `Cashfree says ${t.status.toLowerCase()}.` };
  return { status: "processing", providerRef: ref };
}

const cashfreePayouts: SettlementProvider = {
  name: "cashfree_payouts",
  async send(p) {
    if (!cashfreePayoutsEnabled)
      return { status: "failed", providerRef: null, reason: "Cashfree Payouts is not connected yet." };
    if (!p.beneficiaryId)
      return {
        status: "failed",
        providerRef: null,
        reason: "The seller's bank account isn't registered with Cashfree yet. Ask them to save it again.",
      };
    const ref = transferIdFor(p.payoutId);
    try {
      const t = await createTransfer({
        transferId: ref,
        beneficiaryId: p.beneficiaryId,
        amountPaise: p.amountPaise,
        remarks: `NEIKart payout ${p.runNo}`,
      });
      return fromTransfer(t, ref);
    } catch (e) {
      // Cashfree's guidance: never retry a transfer blindly; read its status first, it may have gone through.
      try {
        return fromTransfer(await getTransfer(ref), ref);
      } catch (again) {
        if (again instanceof CashfreeError && again.status === 404)
          return {
            status: "failed",
            providerRef: ref,
            reason: e instanceof CashfreeError ? `Cashfree refused it (${e.code ?? e.status}).` : "Cashfree could not be reached.",
          };
        // Unknown: leave it in progress; the next check reads the status.
        return { status: "processing", providerRef: ref };
      }
    }
  },
  async check(ref) {
    try {
      return fromTransfer(await getTransfer(ref), ref);
    } catch (e) {
      // No transfer under this reference: it was never created, so nothing can still be paid with it.
      if (e instanceof CashfreeError && e.status === 404)
        return { status: "failed", providerRef: ref, reason: "Cashfree has no transfer with this reference." };
      return null;
    }
  },
};

/**
 * The line reference for a payout in a bank file: two groups of six from the end of the payout id. Split so it never
 * holds a long run of digits that a bank's upload check (or ours) could take for an account number.
 */
export function bankFileRef(payoutId: string): string {
  const tail = payoutId.replaceAll("-", "").slice(-12).toUpperCase();
  return `BF-${tail.slice(0, 6)}-${tail.slice(6)}`;
}

const bankFile: SettlementProvider = {
  name: "bank_file",
  async send(p) {
    // The line reference printed in the bank file; the UTR is typed in once the bank has paid it.
    return { status: "processing", providerRef: bankFileRef(p.payoutId) };
  },
  async check() {
    return null;
  },
};

const simulator: SettlementProvider = {
  name: "simulator",
  async send(p) {
    return {
      status: "paid",
      utr: `SIM${randomBytes(6).toString("hex").toUpperCase()}`,
      providerRef: `sim_${p.payoutId.replaceAll("-", "").slice(0, 20)}`,
    };
  },
  async check() {
    return null;
  },
};

export const settlementProvider = (name: SettlementProviderName): SettlementProvider =>
  name === "cashfree_payouts" ? cashfreePayouts : name === "bank_file" ? bankFile : simulator;

/**
 * Test mode (no money moves) is offered unless live Cashfree Payouts keys are connected in production, so the
 * owner can rehearse a run on staging without paying anyone.
 */
export const simulatorAllowed = () => !(cashfreePayoutsEnabled && cashfreeMode === "production" && env.NODE_ENV === "production");

/** Which ways of paying are available right now, for the "Run payouts" dialog. */
export function availableProviders(): { name: SettlementProviderName; available: boolean }[] {
  return [
    { name: "cashfree_payouts", available: cashfreePayoutsEnabled },
    { name: "bank_file", available: true },
    { name: "simulator", available: simulatorAllowed() },
  ];
}

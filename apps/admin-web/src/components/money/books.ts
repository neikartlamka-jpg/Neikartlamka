import { ta, type AdminKey } from "@toumun/i18n/admin";
import { moneyShort } from "@/lib/format";

/** Helpers for the commission, ledger, reconciliation, COD and tax pages. Server and client safe. */

const KNOWN_ACCOUNTS = new Set([
  "platform_cash",
  "gateway_clearing",
  "cod_receivable",
  "seller_payable",
  "commission_revenue",
  "delivery_revenue",
  "own_store_revenue",
  "gst_output",
  "payment_fee_revenue",
  "payment_fee_gst",
  "tcs_payable",
  "tds_payable",
  "customer_refunds",
  "marketing_expense",
  "adjustment_expense",
  "adjustment_revenue",
  "cod_shortage_expense",
  "cod_excess_revenue",
]);

/** "seller_payable:<id>" → "Owed to shops"; unknown codes are shown as they are. */
export function accountName(code: string): string {
  const base = code.split(":")[0]!;
  return KNOWN_ACCOUNTS.has(base) ? ta(`admin.money.ledger.account.${base}` as AdminKey) : code;
}

/** Headline money that may be negative: "−₹1,234". */
export const kpiMoney = (paise: number) =>
  paise < 0 ? `−${moneyShort(-paise)}` : moneyShort(paise);

/** A YYYY-MM-DD from the URL, or nothing (the API refuses anything else). */
export const isoDateOr = (v: string | undefined) =>
  v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : undefined;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const uuidOr = (v: string | undefined) => (v && UUID.test(v) ? v : undefined);

/** A YYYY-MM from the URL, or nothing. */
export const monthOr = (v: string | undefined) =>
  v && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : undefined;

const MONTH = new Intl.DateTimeFormat("en-IN", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
/** This month and the 6 before it, newest first, in India time: [{ value: "2026-12", label: "Dec 2026" }, …]. */
export function recentMonths(count = 7, now = new Date()) {
  const india = new Date(now.getTime() + 5.5 * 3_600_000);
  const out: { value: string; label: string }[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(india.getUTCFullYear(), india.getUTCMonth() - i, 1));
    out.push({
      value: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`,
      label: MONTH.format(d),
    });
  }
  return out;
}

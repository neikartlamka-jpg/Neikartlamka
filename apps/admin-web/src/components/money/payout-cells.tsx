import { ta, type AdminKey } from "@toumun/i18n/admin";
import type { UpcomingSellerRow } from "@toumun/contracts";

/** "Bank · HDFC0001234 · ••4321" with verified / not verified under it, or a quiet "No account". */
export function AccountCell({ account }: { account: UpcomingSellerRow["account"] }) {
  if (!account) return <span className="text-ink-3">{ta("admin.money.payouts.noAccount")}</span>;
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="num truncate text-body-sm">
        {ta(`admin.money.payouts.method.${account.method}` as AdminKey)} · {account.masked}
      </span>
      <span
        className={account.verified ? "text-caption text-success" : "text-caption text-warning"}
      >
        {account.verified
          ? ta("admin.money.payouts.verified")
          : ta("admin.money.payouts.notVerified")}
      </span>
    </span>
  );
}

const HISTORY: Record<string, AdminKey> = {
  "money.payout_run.create": "admin.money.run.h.create",
  "money.payout_run.submit": "admin.money.run.h.submit",
  "money.payout_run.approve": "admin.money.run.h.approve",
  "money.payout_run.send": "admin.money.run.h.send",
  "money.payout_run.cancel": "admin.money.run.h.cancel",
  "money.payout_run.drop": "admin.money.run.h.drop",
  "money.payout_run.bank_file": "admin.money.run.h.bankFile",
  "money.payout.paid": "admin.money.payout.h.paid",
  "money.payout.failed": "admin.money.payout.h.failed",
  "money.payout.retry": "admin.money.payout.h.retry",
  "money.payout.release": "admin.money.payout.h.release",
};

/** Money audit entries with plain words for the History component (unknown actions keep their code). */
export function moneyHistory<T extends { action: string }>(items: T[]): T[] {
  return items.map((h) => (HISTORY[h.action] ? { ...h, action: ta(HISTORY[h.action]!) } : h));
}

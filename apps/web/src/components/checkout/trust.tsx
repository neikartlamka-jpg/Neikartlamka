import { ArrowCounterClockwise, HandCoins, LockKey, SealCheck } from "@phosphor-icons/react/ssr";
import { useT } from "@toumun/i18n/react";
import { cn } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";

/** White panel used for every block on cart, checkout and order pages (matches the home "shelf"). */
export const PANEL = "rounded-md bg-surface shadow-e1 ring-1 ring-line/70";

/** Cash on delivery limit shown to shoppers (₹3,000). */
const COD_LIMIT_PAISE = 300_000;

/**
 * Plain trust lines under a price summary. Facts only, no badges or seals we don't have.
 * Rendered only inside client components (cart, checkout), so it reads the language with useT.
 */
export function SummaryTrust({ className }: { className?: string }) {
  const t = useT();
  const lines = [
    { icon: LockKey, text: t("web.checkout.trustPayments") },
    { icon: HandCoins, text: t("web.checkout.trustCod", { amount: formatINR(COD_LIMIT_PAISE) }) },
    { icon: ArrowCounterClockwise, text: t("web.checkout.trustReturns") },
    { icon: SealCheck, text: t("web.checkout.trustVerified") },
  ];
  return (
    <ul className={cn("flex flex-col gap-2.5", className)} aria-label={t("web.checkout.trustLabel")}>
      {lines.map(({ icon: Icon, text }) => (
        <li key={text} className="flex items-start gap-2.5 text-caption text-ink-2">
          <Icon size={16} aria-hidden className="mt-px shrink-0 text-navy" />
          {text}
        </li>
      ))}
    </ul>
  );
}

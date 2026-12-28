import Link from "@/components/link";
import { ArrowSquareOut, Phone, Scales } from "@phosphor-icons/react/ssr";
import { getT } from "@/lib/prefs";

/** National Consumer Helpline (Department of Consumer Affairs, Government of India). */
export const NCH = {
  phone: "1915",
  url: "https://consumerhelpline.gov.in",
  label: "consumerhelpline.gov.in",
} as const;

/** One line for the footer. */
export async function ConsumerHelplineLine() {
  const t = await getT();
  return (
    <p>
      {t("web.footer.helplineLead")}{" "}
      <a href={`tel:${NCH.phone}`} className="font-medium text-ink tabular-nums hover:underline">
        {NCH.phone}
      </a>{" "}
      ·{" "}
      <a
        href={NCH.url}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-ink hover:underline"
      >
        {NCH.label}
      </a>
    </p>
  );
}

/** The escalation path, for the help centre: us first, then the grievance officer, then the NCH. */
export async function ConsumerHelplineCard({ className = "" }: { className?: string }) {
  const t = await getT();
  return (
    <section aria-labelledby="nch-h" className={className}>
      <h2 id="nch-h" className="flex items-center gap-2 text-h3 font-semibold text-ink">
        <Scales size={22} aria-hidden className="text-navy" /> {t("web.help.nchTitle")}
      </h2>
      <p className="max-w-2xl mt-1.5 text-body-sm text-ink-2">
        {t("web.help.nchBefore")}{" "}
        <Link href="/legal/grievance" className="font-medium text-navy hover:underline">
          {t("web.help.nchLink")}
        </Link>
        {t("web.help.nchAfter")}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <a
          href={`tel:${NCH.phone}`}
          className="inline-flex min-h-11 items-center gap-2 rounded-sm border border-control px-3 text-body-sm font-medium text-ink hover:border-ink hover:bg-sunken"
        >
          <Phone size={16} aria-hidden /> {t("web.help.nchCall", { phone: NCH.phone })}
        </a>
        <a
          href={NCH.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center gap-2 rounded-sm border border-control px-3 text-body-sm font-medium text-ink hover:border-ink hover:bg-sunken"
        >
          {NCH.label} <ArrowSquareOut size={14} aria-hidden />
          <span className="sr-only">{t("web.chrome.newTab")}</span>
        </a>
      </div>
    </section>
  );
}

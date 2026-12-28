import { ts } from "@toumun/i18n/seller";
import { Panel } from "@/components/hub";

/** The three steps of a dispute, beside the list and the thread. */
export function HowItWorks() {
  return (
    <Panel title={ts("seller.disputes.howItWorks")} id="how" bodyClassName="p-4">
      <ol className="flex flex-col gap-3 text-body-sm text-ink-2">
        {[
          ts("seller.disputes.howStep1"),
          ts("seller.disputes.howStep2"),
          ts("seller.disputes.howStep3"),
        ].map((s, i) => (
          <li key={s} className="flex gap-3">
            <span
              aria-hidden="true"
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-caption font-semibold text-navy"
            >
              {i + 1}
            </span>
            <span className="min-w-0">{s}</span>
          </li>
        ))}
      </ol>
      <p className="mt-3 border-t border-line pt-3 text-caption text-ink-3">
        {ts("seller.disputes.howNote")}
      </p>
    </Panel>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useDataSaver, useT } from "@toumun/i18n/react";
import { cn } from "@toumun/ui-web";
import { setDataSaver } from "@/lib/prefs-actions";
import { LanguageSelect } from "./language-select";

const PANEL = "rounded-md bg-surface shadow-e1 ring-1 ring-line/70 p-4 sm:p-5";

/** Account settings panel: language and data saver. */
export function PreferencesPanel({ dataSaverChoice }: { dataSaverChoice: boolean | null }) {
  const t = useT();
  const active = useDataSaver();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const auto = dataSaverChoice === null && active;
  return (
    <section aria-labelledby="prefs" className={PANEL}>
      <h2 id="prefs" className="text-h3 font-semibold text-ink">
        {t("prefs.title")}
      </h2>
      <div className="mt-3 flex flex-col gap-1">
        <LanguageSelect />
        <p className="text-caption text-ink-3">{t("prefs.languageHelp")}</p>
      </div>
      <div className="mt-4 flex min-h-14 items-center justify-between gap-3 border-t border-line pt-3">
        <span>
          <span className="block text-body-sm font-medium text-ink">{t("prefs.dataSaver")}</span>
          <span className="block text-caption text-ink-3">
            {auto ? t("prefs.dataSaverAuto") : t("prefs.dataSaverHelp")}
          </span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={active}
          aria-label={t("prefs.dataSaver")}
          disabled={pending}
          onClick={() =>
            start(async () => {
              await setDataSaver(active ? "off" : "on");
              setSaved(true);
              router.refresh();
            })
          }
          className={cn(
            "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-50",
            active ? "bg-navy" : "bg-control",
          )}
        >
          <span
            className={cn(
              "inline-block size-5 rounded-full bg-white shadow-e1 transition-transform",
              active ? "translate-x-6" : "translate-x-1",
            )}
          />
        </button>
      </div>
      <p aria-live="polite" className="text-body-sm text-success">
        {saved && !pending ? t("prefs.saved") : ""}
      </p>
    </section>
  );
}

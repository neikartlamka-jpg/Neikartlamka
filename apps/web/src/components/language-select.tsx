"use client";

import { useRouter } from "next/navigation";
import { useId, useTransition } from "react";
import { CaretDown, Translate } from "@/components/icons";
import { pickerLocales } from "@toumun/i18n";
import { useLocale, useT } from "@toumun/i18n/react";
import { cn } from "@toumun/ui-web";
import { setLocale } from "@/lib/prefs-actions";

/** Language select (Account → Settings). Saves a cookie, then refreshes so server-rendered text follows. */
export function LanguageSelect({ className }: { className?: string }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [pending, start] = useTransition();
  const id = useId();
  const options = pickerLocales();
  if (options.length < 2) return null;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <label
        htmlFor={id}
        className="inline-flex items-center gap-1.5 text-body-sm text-ink-2"
      >
        <Translate size={16} aria-hidden />
        {t("prefs.language")}
      </label>
      <span className="relative inline-flex items-center">
        <select
          id={id}
          value={locale}
          disabled={pending}
          onChange={(e) => {
            const next = e.target.value;
            start(async () => {
              await setLocale(next);
              router.refresh();
            });
          }}
          className="h-10 cursor-pointer appearance-none rounded-sm border border-control bg-surface pr-9 pl-3 text-body-sm font-medium text-ink hover:border-ink disabled:opacity-60"
        >
          {options.map((l) => (
            <option key={l.code} value={l.code} lang={l.htmlLang}>
              {l.label === l.english ? l.label : `${l.label} (${l.english})`}
            </option>
          ))}
        </select>
        <CaretDown
          size={14}
          aria-hidden
          className="pointer-events-none absolute right-3 text-ink-3"
        />
      </span>
    </div>
  );
}

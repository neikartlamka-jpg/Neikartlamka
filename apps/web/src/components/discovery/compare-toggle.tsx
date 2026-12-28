"use client";

import { Scales } from "@/components/icons";
import { cn } from "@toumun/ui-web";
import { useT } from "@toumun/i18n/react";
import { toggleCompare, useCompareList, type CompareEntry } from "@/lib/history";

/** Tells the compare bar to show a one-line message (list full, different category). */
export const COMPARE_MSG_EVENT = "nk:compare-msg";

/**
 * "Compare" checkbox. On a card it sits on the photo, above the card's stretched link;
 * on the product page it is a full row ("Add to compare").
 */
export function CompareToggle({
  item,
  variant = "card",
  className,
}: {
  item: CompareEntry;
  variant?: "card" | "page";
  className?: string;
}) {
  const t = useT();
  const list = useCompareList();
  const checked = list.some((x) => x.id === item.id);
  const onChange = () => {
    const msg = toggleCompare(item, t);
    window.dispatchEvent(
      new CustomEvent(COMPARE_MSG_EVENT, { detail: msg ?? (checked ? null : "added") }),
    );
  };
  if (variant === "page") {
    return (
      <label
        className={cn(
          "inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-body-sm font-medium text-ink",
          className,
        )}
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={onChange}
          className="size-5 shrink-0 accent-navy"
        />
        <Scales size={18} aria-hidden className="text-ink-2" />
        {checked ? t("web.compare.added") : t("web.compare.add")}
      </label>
    );
  }
  return (
    <label
      className={cn(
        "relative z-10 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-xs bg-surface/95 px-1.5 text-caption font-medium text-ink shadow-e1 ring-1 ring-line/70 hover:ring-ink/40",
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="size-3.5 shrink-0 accent-navy"
        aria-label={t("web.compare.compareItem", { title: item.title })}
      />
      <span aria-hidden>{t("web.compare.title")}</span>
    </label>
  );
}

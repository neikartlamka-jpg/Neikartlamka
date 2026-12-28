"use client";

import Image from "@/components/img";
import Link from "@/components/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Scales, X } from "@/components/icons";
import { buttonClass } from "@toumun/ui-web";
import { clearCompare, COMPARE_MAX, removeFromCompare, useCompareList } from "@/lib/history";
import { useT } from "@toumun/i18n/react";
import { COMPARE_MSG_EVENT } from "./compare-toggle";

/** Floating tray while the compare list has items: thumbnails, "Compare now" and "Clear". */
export function CompareBar() {
  const t = useT();
  const list = useCompareList();
  const path = usePathname();
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const on = (e: Event) => {
      const detail = (e as CustomEvent<string | null>).detail;
      setMsg(detail && detail !== "added" ? detail : null);
      clearTimeout(timer);
      timer = setTimeout(() => setMsg(null), 5000);
    };
    window.addEventListener(COMPARE_MSG_EVENT, on);
    return () => {
      window.removeEventListener(COMPARE_MSG_EVENT, on);
      clearTimeout(timer);
    };
  }, []);

  // Never stack a third bar over the cart's total bar and the tab bar.
  if (["/compare", "/checkout", "/cart"].some((p) => path.startsWith(p))) return null;
  const onProduct = path.startsWith("/p/"); // phones there have the buy bar instead
  if (!list.length && !msg) return null;

  return (
    <div
      role="region"
      aria-label={t("web.compare.list")}
      className={`${onProduct ? "max-lg:hidden" : ""}bar-enter max-w-3xl fixed inset-x-2 bottom-[calc(8.25rem+env(safe-area-inset-bottom))] z-40 mx-auto rounded-md bg-surface p-2.5 shadow-e3 ring-1 ring-line sm:inset-x-4 lg:bottom-4`}
    >
      <p
        aria-live="polite"
        className={
          msg ? "mb-2 rounded-xs bg-warning-subtle px-2.5 py-1.5 text-caption text-ink" : "sr-only"
        }
      >
        {msg ?? ""}
      </p>
      {list.length ? (
        <div className="flex items-center gap-3">
          <Scales size={22} aria-hidden className="hidden shrink-0 text-navy sm:block" />
          <ul className="flex min-w-0 flex-1 gap-1.5">
            {list.map((x) => (
              <li
                key={x.id}
                className="relative size-12 shrink-0 overflow-hidden rounded-xs bg-canvas ring-1 ring-line"
              >
                {x.imageKey ? (
                  <Image
                    src={x.imageKey}
                    alt={x.title}
                    fill
                    sizes="48px"
                    className="object-cover"
                  />
                ) : null}
                <button
                  type="button"
                  onClick={() => removeFromCompare(x.id)}
                  aria-label={t("web.compare.removeItem", { title: x.title })}
                  className="absolute top-0 right-0 inline-flex size-5 items-center justify-center rounded-bl-xs bg-ink/70 text-white hover:bg-ink"
                >
                  <X size={10} weight="bold" aria-hidden />
                </button>
              </li>
            ))}
            {Array.from({ length: COMPARE_MAX - list.length }, (_, i) => (
              <li
                key={i}
                aria-hidden
                className="hidden size-12 shrink-0 rounded-xs border border-dashed border-line sm:block"
              />
            ))}
          </ul>
          <button
            type="button"
            onClick={clearCompare}
            className="hidden h-10 shrink-0 px-2 text-body-sm font-medium text-ink-2 underline hover:text-ink sm:inline"
          >
            {t("web.compare.clear")}
          </button>
          <Link
            href={`/compare?ids=${list.map((x) => x.id).join(",")}`}
            aria-disabled={list.length < 2}
            className={buttonClass({
              size: "sm",
              className: list.length < 2 ? "pointer-events-none h-10 opacity-50" : "h-10",
            })}
          >
            {t("web.compare.compareCount", { count: list.length })}
          </Link>
        </div>
      ) : null}
    </div>
  );
}

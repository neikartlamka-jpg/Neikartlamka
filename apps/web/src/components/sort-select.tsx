"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CaretDown } from "@/components/icons";
import { useT } from "@toumun/i18n/react";

export function SortSelect({ value, options }: { value: string; options: [string, string][] }) {
  const t = useT();
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  return (
    <label className="relative inline-flex items-center">
      <span className="sr-only">{t("web.sort.by")}</span>
      <select
        value={value}
        onChange={(e) => {
          const u = new URLSearchParams(sp);
          u.set("sort", e.target.value);
          u.delete("cursor");
          router.push(`${path}?${u.toString()}`, { scroll: false });
        }}
        className="h-10 cursor-pointer appearance-none rounded-sm border border-control bg-surface pr-9 pl-3 text-body-sm font-medium text-ink hover:border-ink"
      >
        {options.map(([k, label]) => (
          <option key={k} value={k}>
            {label}
          </option>
        ))}
      </select>
      <CaretDown
        size={14}
        aria-hidden
        className="pointer-events-none absolute right-3 text-ink-3"
      />
    </label>
  );
}

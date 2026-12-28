"use client";

import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Scales, X } from "@/components/icons";
import { EmptyState, buttonClass } from "@toumun/ui-web";
import { useT } from "@toumun/i18n/react";
import { removeFromCompare, useCompareList } from "@/lib/history";

/** /compare without ids: open the list saved on this device, or explain how to start one. */
export function CompareFromDevice() {
  const t = useT();
  const list = useCompareList();
  const router = useRouter();
  const ids = list.map((x) => x.id).join(",");
  useEffect(() => {
    if (ids) router.replace(`/compare?ids=${ids}`);
  }, [ids, router]);
  return (
    <div className="container-page pt-6">
      <div className="rounded-md bg-surface p-6 shadow-e1 ring-1 ring-line/70">
        <Scales size={36} aria-hidden className="mx-auto text-navy" />
        <EmptyState
          title={t("web.compare.emptyTitle")}
          body={t("web.compare.emptyBody")}
          action={
            <Link href="/search" className={buttonClass({ variant: "secondary" })}>
              {t("web.compare.browse")}
            </Link>
          }
        />
      </div>
    </div>
  );
}

/** Removes one column and reloads the table without it. */
export function CompareRemove({ id, title }: { id: string; title: string }) {
  const t = useT();
  const router = useRouter();
  const list = useCompareList();
  return (
    <button
      type="button"
      onClick={() => {
        removeFromCompare(id);
        const rest = list.filter((x) => x.id !== id).map((x) => x.id);
        const fromUrl = new URLSearchParams(window.location.search).get("ids")?.split(",") ?? [];
        const next = (rest.length ? rest : fromUrl.filter((x) => x !== id)).join(",");
        router.replace(next ? `/compare?ids=${next}` : "/compare");
      }}
      className="inline-flex h-9 w-fit items-center gap-1 rounded-xs px-1.5 text-caption font-medium text-ink-2 hover:bg-sunken hover:text-ink"
      aria-label={t("web.compare.removeItem", { title })}
    >
      <X size={12} aria-hidden /> {t("cart.remove")}
    </button>
  );
}

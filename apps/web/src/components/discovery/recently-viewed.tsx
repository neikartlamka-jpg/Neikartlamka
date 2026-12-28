"use client";

import { useEffect, useState } from "react";
import type { ProductCard } from "@toumun/contracts";
import { ProductRail } from "@/components/product-card";
import { Shelf } from "@/components/shelf";
import { clearRecentlyViewed, loadRecentlyViewed } from "@/lib/history";
import { useSignedIn } from "@/components/session-hint";
import { useT } from "@toumun/i18n/react";

/**
 * "Recently viewed" row. Loads after the page (it is personal, so never cached with the page)
 * and hides itself when empty. `excludeId` leaves out the product being viewed.
 */
export function RecentlyViewed({
  point,
  excludeId,
  title,
}: {
  point?: { lng: number; lat: number };
  excludeId?: string;
  title?: string;
}) {
  const t = useT();
  const signedIn = useSignedIn();
  const [items, setItems] = useState<ProductCard[] | null>(null);
  const lng = point?.lng;
  const lat = point?.lat;

  useEffect(() => {
    let live = true;
    void loadRecentlyViewed(
      lng != null && lat != null ? { lng, lat } : undefined,
      13,
      signedIn,
    ).then((r) => {
      if (live) setItems(r);
    });
    return () => {
      live = false;
    };
  }, [lng, lat, signedIn]);

  const shown = (items ?? []).filter((p) => p.id !== excludeId).slice(0, 12);
  if (!shown.length) return null;
  return (
    <Shelf
      id="recently-viewed"
      title={title ?? t("web.browse.recentlyViewed")}
      note={
        <button
          type="button"
          onClick={() => {
            setItems([]);
            void clearRecentlyViewed();
          }}
          className="text-caption font-medium text-navy underline hover:text-navy-pressed sm:text-body-sm"
        >
          {t("web.browse.clearHistory")}
        </button>
      }
    >
      <ProductRail items={shown} />
    </Shelf>
  );
}

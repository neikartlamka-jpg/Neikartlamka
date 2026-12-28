"use client";

import { useEffect, useState } from "react";
import type { ProductCard } from "@toumun/contracts";
import { ProductRail } from "@/components/product-card";
import { Shelf } from "@/components/shelf";
import { useSignedIn } from "@/components/session-hint";
import { clientApi } from "@/lib/client-api";
import { useT } from "@toumun/i18n/react";

/**
 * "Buy again": things from the customer's delivered orders that are still on sale.
 * Signed-in customers only; personal, so it loads after the page and hides itself when empty.
 */
export function BuyAgain({ point }: { point?: { lng: number; lat: number } }) {
  const t = useT();
  const signedIn = useSignedIn();
  const [items, setItems] = useState<ProductCard[]>([]);
  const lng = point?.lng;
  const lat = point?.lat;

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    clientApi.engagement
      .buyAgain({ limit: 12, point: lng != null && lat != null ? { lng, lat } : undefined })
      .then((r) => {
        if (live) setItems(r);
      })
      .catch(() => {
        /* A personal row: leave it out rather than show an error on the home page. */
      });
    return () => {
      live = false;
    };
  }, [signedIn, lng, lat]);

  if (!signedIn || !items.length) return null;
  return (
    <Shelf id="buy-again" title={t("web.browse.buyAgain")} note={t("web.browse.buyAgainNote")}>
      <ProductRail items={items} />
    </Shelf>
  );
}

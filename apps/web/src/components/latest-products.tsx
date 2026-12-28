"use client";

import { useState } from "react";
import type { ProductCard as Card, ListingFiltersInput } from "@toumun/contracts";
import { Button } from "@toumun/ui-web";
import { useT } from "@toumun/i18n/react";
import { ProductGrid } from "./product-card";

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

/**
 * New arrivals, newest first (second-hand items are left out by the caller's `filters`, phase1plan.md 9.11).
 * The first page is rendered on the server; "Show more" fetches the next page from the same
 * catalog.search call, with the same filters, that the apps use.
 */
export function LatestProducts({
  first,
  nextCursor,
  total,
  point,
  filters,
  pageSize,
  hiddenIds,
}: {
  first: Card[];
  nextCursor: string | null;
  total: number;
  point: { lng: number; lat: number } | null;
  /** The same filters as the first page, so every page holds the same kind of item. */
  filters?: ListingFiltersInput;
  pageSize: number;
  /** Items the team hid from this row (Website → Homepage); left out of later pages too. */
  hiddenIds?: string[];
}) {
  const t = useT();
  const [items, setItems] = useState(first);
  const [cursor, setCursor] = useState(nextCursor);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  async function more() {
    if (!cursor) return;
    setLoading(true);
    setFailed(false);
    try {
      const res = await fetch(`${API}/rpc/catalog/search`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          json: {
            q: "",
            sort: "newest",
            limit: pageSize,
            cursor,
            ...(filters ? { filters } : {}),
            ...(point ? { point } : {}),
          },
        }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const { json } = (await res.json()) as {
        json: { page: { items: Card[]; nextCursor: string | null } };
      };
      setItems((prev) => {
        const seen = new Set([...prev.map((p) => p.id), ...(hiddenIds ?? [])]);
        return [...prev, ...json.page.items.filter((p) => !seen.has(p.id))];
      });
      setCursor(json.page.nextCursor);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <ProductGrid items={items} wide />
      <div className="mt-5 flex flex-col items-center gap-2">
        <p className="text-caption text-ink-3 tabular-nums" aria-live="polite">
          {t("web.home.showingProducts", { shown: items.length, total })}
        </p>
        {cursor ? (
          <Button variant="secondary" onClick={more} loading={loading} className="min-w-56">
            {t("web.home.showMoreProducts")}
          </Button>
        ) : (
          <p className="text-body-sm text-ink-2">{t("web.home.seenEverything")}</p>
        )}
        {failed ? (
          <p className="text-body-sm text-danger" role="alert">
            {t("web.home.loadMoreFailed")}
          </p>
        ) : null}
      </div>
    </>
  );
}

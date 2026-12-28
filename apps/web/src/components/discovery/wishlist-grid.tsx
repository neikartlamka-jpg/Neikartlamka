"use client";

import Link from "@/components/link";
import { useState } from "react";
import { Trash } from "@/components/icons";
import type { ProductCard as Card } from "@toumun/contracts";
import { EmptyState, buttonClass } from "@toumun/ui-web";
import { ProductCard } from "@/components/product-card";
import { useT } from "@toumun/i18n/react";
import { setSaved } from "@/lib/wishlist";

/** The account wishlist: product cards with a plain "Remove" under each. */
export function WishlistGrid({ initial }: { initial: Card[] }) {
  const t = useT();
  const [items, setItems] = useState(initial);
  const [msg, setMsg] = useState<string | null>(null);

  if (!items.length) {
    return (
      <div className="rounded-md bg-surface shadow-e1 ring-1 ring-line/70">
        <EmptyState
          title={t("web.wishlist.emptyTitle")}
          body={t("web.wishlist.emptyBody")}
          action={
            <Link href="/" className={buttonClass({ variant: "secondary" })}>
              {t("web.wishlist.continueShopping")}
            </Link>
          }
        />
      </div>
    );
  }

  const remove = async (p: Card) => {
    setItems((xs) => xs.filter((x) => x.id !== p.id));
    const err = await setSaved(p.id, false, t("web.wishlist.updateFailed"));
    if (err) {
      setItems((xs) => (xs.some((x) => x.id === p.id) ? xs : [p, ...xs]));
      setMsg(err);
    } else setMsg(t("web.wishlist.removed", { title: p.title }));
  };

  return (
    <section aria-label={t("web.wishlist.savedItems")}>
      <p aria-live="polite" className="sr-only">
        {msg}
      </p>
      <ul className="grid grid-cols-2 gap-1.5 sm:gap-2 md:grid-cols-3 xl:grid-cols-4">
        {items.map((p) => (
          <li key={p.id} className="flex flex-col gap-1">
            <ProductCard p={p} className="w-full flex-1" />
            <button
              type="button"
              onClick={() => void remove(p)}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-sm text-body-sm font-medium text-ink-2 hover:bg-sunken hover:text-ink"
            >
              <Trash size={16} aria-hidden /> {t("cart.remove")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

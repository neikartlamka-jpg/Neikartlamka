"use client";

import Image from "@/components/img";
import Link from "@/components/link";
import { useState } from "react";
import { Bell, TrendDown, Trash } from "@/components/icons";
import type { StockAlert } from "@toumun/contracts";
import { Badge, EmptyState, buttonClass } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import { formatDate } from "@toumun/utils/date";
import { clientApi, errorMessage } from "@/lib/client-api";
import { useT } from "@toumun/i18n/react";

export function AlertList({ initial }: { initial: StockAlert[] }) {
  const t = useT();
  const [alerts, setAlerts] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  if (!alerts.length) {
    return (
      <div className="rounded-md bg-surface shadow-e1 ring-1 ring-line/70">
        <EmptyState
          title={t("web.alerts.emptyTitle")}
          body={t("web.alerts.emptyBody")}
          action={
            <Link href="/" className={buttonClass({ variant: "secondary" })}>
              {t("web.wishlist.continueShopping")}
            </Link>
          }
        />
      </div>
    );
  }

  const remove = async (id: string) => {
    setBusy(id);
    setMsg(null);
    try {
      await clientApi.engagement.removeAlert({ id });
      setAlerts((xs) => xs.filter((x) => x.id !== id));
      setMsg(t("web.alerts.removed"));
    } catch (e) {
      setMsg(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section
      aria-label={t("web.alerts.yours")}
      className="rounded-md bg-surface shadow-e1 ring-1 ring-line/70"
    >
      <p aria-live="polite" className="sr-only">
        {msg}
      </p>
      <ul className="divide-y divide-line">
        {alerts.map((a) => (
          <li key={a.id} className="flex items-center gap-3 p-3 sm:gap-4 sm:p-4">
            <Link
              href={`/p/${a.product.slug}`}
              className="relative size-16 shrink-0 overflow-hidden rounded-sm bg-canvas sm:size-20"
            >
              {a.product.image ? (
                <Image
                  src={a.product.image.key}
                  alt={a.product.image.alt}
                  fill
                  sizes="80px"
                  className="object-cover"
                />
              ) : null}
            </Link>
            <div className="min-w-0 flex-1">
              <Link
                href={`/p/${a.product.slug}`}
                className="line-clamp-2 text-body-sm font-medium text-ink hover:underline"
              >
                {a.product.title}
                {a.variantLabel ? <span className="text-ink-2"> · {a.variantLabel}</span> : null}
              </Link>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-ink-2">
                {a.kind === "back_in_stock" ? (
                  <span className="inline-flex items-center gap-1">
                    <Bell size={14} aria-hidden /> {t("web.alerts.backInStock")}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <TrendDown size={14} aria-hidden />{" "}
                    {t("web.alerts.priceBelow", {
                      price: formatINR(a.targetPricePaise ?? a.pricePaise),
                    })}
                  </span>
                )}
                <span>· {t("web.alerts.now", { price: formatINR(a.pricePaise) })}</span>
                <span>
                  · {a.available > 0 ? t("web.product.inStock") : t("web.product.outOfStock")}
                </span>
              </p>
              <p className="mt-1">
                {a.notifiedAt ? (
                  <Badge tone="success">
                    {t("web.alerts.sent", { date: formatDate(a.notifiedAt) })}
                  </Badge>
                ) : (
                  <Badge tone="navy">
                    {t("web.alerts.watchingSince", { date: formatDate(a.createdAt) })}
                  </Badge>
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => remove(a.id)}
              disabled={busy === a.id}
              className={buttonClass({ variant: "ghost", size: "sm", className: "h-11 shrink-0" })}
              aria-label={t("web.alerts.removeFor", { title: a.product.title })}
            >
              <Trash size={16} aria-hidden />{" "}
              <span className="hidden sm:inline">{t("cart.remove")}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

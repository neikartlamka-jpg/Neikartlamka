import type { Metadata } from "next";
import Link from "@/components/link";
import { CaretRight } from "@phosphor-icons/react/ssr";
import { CartView } from "@/components/cart-view";
import { getPlace, pointOf } from "@/lib/location";
import { getT } from "@/lib/prefs";
import { getMe } from "@/lib/session";
import { PageTransition } from "@/components/page-transition";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("cart.title"), robots: { index: false } };
}

export default async function CartPage() {
  const [place, me, t] = await Promise.all([getPlace(), getMe(), getT()]);
  return (
    <PageTransition>
    <div className="container-page pt-3 md:pt-4">
      <nav aria-label={t("web.orders.breadcrumb")} className="mb-2">
        <ol className="flex items-center gap-1 text-caption text-ink-3">
          <li>
            <Link href="/" className="hover:text-ink hover:underline">
              {t("nav.home")}
            </Link>
          </li>
          <li className="flex items-center gap-1" aria-current="page">
            <CaretRight size={10} aria-hidden /> {t("nav.cart")}
          </li>
        </ol>
      </nav>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-h1 font-semibold text-ink">{t("cart.title")}</h1>
        <p className="text-body-sm text-ink-2">
          {t("web.cart.deliveringTo")}{" "}
          <span className="font-medium text-ink">
            {place.label}, {place.pincode}
          </span>
        </p>
      </div>
      <CartView point={pointOf(place)} signedIn={Boolean(me?.name)} />
    </div>
    </PageTransition>
  );
}

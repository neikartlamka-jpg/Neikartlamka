import type { Metadata } from "next";
import Link from "@/components/link";
import { CaretLeft, LockKey, Question } from "@phosphor-icons/react/ssr";
import { SelvedgeStripe } from "@toumun/ui-web";
import { Checkout } from "@/components/checkout/checkout";
import { BrandName } from "@/components/wordmark";
import { api } from "@/lib/api";
import { getT } from "@/lib/prefs";
import { getMe, userApi } from "@/lib/session";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("checkout.title"), robots: { index: false } };
}

export default async function CheckoutPage() {
  // Guests may check out too (phase1plan.md 9.2): no redirect to sign-in here.
  const [me, t] = await Promise.all([getMe(), getT()]);
  const [addresses, localities] = await Promise.all([
    me ? (await userApi()).account.addresses({}) : Promise.resolve([]),
    api.location.localities({}),
  ]);
  return (
    <div data-focused-layout className="flex min-h-dvh flex-col">
      {/* Enclosed checkout: wordmark, "Secure checkout" and help. Nothing else to wander off to. */}
      <header className="sticky top-0 z-40 border-b border-line bg-surface" style={{ viewTransitionName: "site-header" }}>
        <SelvedgeStripe height={4} />
        <div className="container-page flex h-14 items-center gap-2">
          <Link
            href="/cart"
            transitionTypes={["nav-back"]}
            className="-ml-2 inline-flex h-11 items-center gap-1 rounded-sm px-2 text-body-sm font-medium text-ink-2 hover:bg-sunken hover:text-ink"
          >
            <CaretLeft size={16} weight="bold" aria-hidden />
            <span className="max-sm:sr-only">{t("checkout.backToCart")}</span>
          </Link>
          <Link href="/" aria-label={t("nav.homeLink")} className="inline-flex h-11 items-center rounded-sm px-1">
            <BrandName className="text-[1.375rem]" />
          </Link>
          <p className="ml-auto inline-flex items-center gap-1.5 text-body-sm font-medium text-ink-2">
            <LockKey size={18} aria-hidden className="text-success" /> {t("checkout.secure")}
          </p>
          <Link
            href="/help"
            className="inline-flex size-11 items-center justify-center rounded-sm text-ink-2 hover:bg-sunken hover:text-ink sm:w-auto sm:gap-1.5 sm:px-2.5"
          >
            <Question size={20} aria-hidden />
            <span className="max-sm:sr-only sm:text-body-sm sm:font-medium">{t("footer.help")}</span>
          </Link>
        </div>
      </header>
      <div className="container-page flex-1 pt-4 pb-8 md:pt-6">
        <h1 className="mb-3 text-h1 font-semibold text-ink">{t("checkout.title")}</h1>
        <Checkout
          addresses={addresses}
          localities={localities}
          me={me ? { name: me.name, phone: me.phone } : null}
        />
      </div>
    </div>
  );
}

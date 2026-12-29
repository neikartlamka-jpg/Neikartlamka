import type { Metadata } from "next";
import Link from "@/components/link";
import {
  CaretDown,
  ChartLineUp,
  CheckCircle,
  IdentificationCard,
  Package,
  Receipt,
  SealCheck,
  Wallet,
} from "@phosphor-icons/react/ssr";
import { buttonClass } from "@toumun/ui-web";
import { getT } from "@/lib/prefs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    // The name is already in it ("Sell on NEIKart"), so not the usual "· NEIKart" suffix.
    title: { absolute: t("web.header.sell") },
    description: t("web.sell.metaDescription"),
    alternates: { canonical: "/sell" },
  };
}

const SELLER_URL = process.env.NEXT_PUBLIC_SELLER_URL ?? "http://localhost:3001";
// "Start selling" is for shops without an account yet: straight to registration, not the sign-in page.
const SELLER_SIGNUP = `${SELLER_URL}/signup`;

const FACTS = [1, 2, 3, 4] as const;
const STEPS = [
  { n: 1, icon: IdentificationCard },
  { n: 2, icon: Package },
  { n: 3, icon: ChartLineUp },
  { n: 4, icon: Wallet },
] as const;
const NEEDS = [1, 2, 3, 4, 5] as const;
const FAQ = [1, 2, 3, 4, 5] as const;

export default async function SellPage() {
  const t = await getT();
  return (
    <div className="container-page flex flex-col gap-3 pt-2.5 sm:pt-3">
      <section
        aria-labelledby="sell-title"
        className="relative overflow-hidden rounded-md bg-navy text-white"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-1/2 [background-image:repeating-linear-gradient(135deg,#fff_0_2px,transparent_2px_12px),repeating-linear-gradient(45deg,#fff_0_2px,transparent_2px_12px)] [mask-image:linear-gradient(to_left,black,transparent)] opacity-[0.12]"
        />
        <div className="relative px-5 py-8 sm:px-10 sm:py-12">
          <p className="text-body-sm text-white/80">{t("web.sell.eyebrow")}</p>
          <h1
            id="sell-title"
            className="max-w-2xl mt-2 text-display font-semibold text-balance md:text-hero"
          >
            {t("web.sell.title")}
          </h1>
          <p className="max-w-xl md:font-normal mt-3 text-body text-white/85 md:text-h3">
            {t("web.sell.lead")}
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <a
              href={SELLER_SIGNUP}
              className="inline-flex h-12 items-center rounded-sm bg-surface px-5 text-body font-semibold text-navy transition-colors hover:bg-navy-subtle"
            >
              {t("web.sell.start")}
            </a>
            <Link
              href="/legal/ranking"
              className="inline-flex h-12 items-center rounded-sm px-5 text-body font-semibold text-white ring-1 ring-white/40 transition-colors hover:bg-white/10"
            >
              {t("footer.ranking")}
            </Link>
          </div>
        </div>
      </section>

      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-md bg-line shadow-e1 ring-1 ring-line/70 lg:grid-cols-4">
        {FACTS.map((n) => (
          <div key={n} className="flex flex-col bg-surface px-4 py-4 sm:px-5">
            <dt className="order-2 text-caption text-ink-3 sm:text-body-sm">{t(`web.sell.fact${n}Label`)}</dt>
            <dd className="order-1 text-h2 font-semibold text-ink sm:text-h1">{t(`web.sell.fact${n}Value`)}</dd>
          </div>
        ))}
      </dl>

      <section
        aria-labelledby="how"
        className="rounded-md bg-surface p-4 shadow-e1 ring-1 ring-line/70 sm:p-6"
      >
        <h2 id="how" className="text-h2 font-semibold text-ink">
          {t("web.sell.how")}
        </h2>
        <ol className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map(({ n, icon: Icon }, i) => (
            <li key={n} className="flex gap-3 lg:flex-col">
              <span className="relative inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-navy">
                <Icon size={24} aria-hidden />
                <span className="absolute -top-1 -right-1 inline-flex size-5 items-center justify-center rounded-full bg-navy text-micro font-semibold text-white tabular-nums">
                  {i + 1}
                </span>
              </span>
              <div>
                <h3 className="text-body font-semibold text-ink">{t(`web.sell.step${n}Title`)}</h3>
                <p className="mt-1 text-body-sm text-ink-2">{t(`web.sell.step${n}Body`)}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_1.4fr]">
        <section
          aria-labelledby="need"
          className="rounded-md bg-surface p-4 shadow-e1 ring-1 ring-line/70 sm:p-6"
        >
          <h2 id="need" className="flex items-center gap-2 text-h3 font-semibold text-ink">
            <Receipt size={22} aria-hidden /> {t("web.sell.needTitle")}
          </h2>
          <ul className="mt-3 flex flex-col gap-2.5">
            {NEEDS.map((n) => (
              <li key={n} className="flex items-start gap-2.5 text-body-sm text-ink-2">
                <CheckCircle
                  size={18}
                  weight="fill"
                  aria-hidden
                  className="mt-px shrink-0 text-success"
                />
                {t(`web.sell.need${n}`)}
              </li>
            ))}
          </ul>
          <p className="mt-4 flex items-start gap-2.5 rounded-sm bg-canvas p-3 text-caption text-ink-2">
            <SealCheck size={18} aria-hidden className="shrink-0 text-navy" />
            {t("web.sell.visit")}
          </p>
        </section>

        <section
          aria-labelledby="faq"
          className="rounded-md bg-surface p-4 shadow-e1 ring-1 ring-line/70 sm:p-6"
        >
          <h2 id="faq" className="text-h3 font-semibold text-ink">
            {t("web.sell.faqTitle")}
          </h2>
          <div className="mt-2 divide-y divide-line">
            {FAQ.map((n) => (
              <details key={n} className="group py-1">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 text-body-sm font-medium text-ink [&::-webkit-details-marker]:hidden">
                  {t(`web.sell.faq${n}Q`)}
                  <CaretDown
                    size={16}
                    aria-hidden
                    className="shrink-0 text-ink-3 transition-transform group-open:rotate-180"
                  />
                </summary>
                <p className="pb-3 text-body-sm text-ink-2">{t(`web.sell.faq${n}A`)}</p>
              </details>
            ))}
          </div>
        </section>
      </div>

      <section
        aria-labelledby="cta"
        className="flex flex-col items-start justify-between gap-4 rounded-md bg-surface p-5 shadow-e1 ring-1 ring-line/70 sm:flex-row sm:items-center sm:p-6"
      >
        <div>
          <h2 id="cta" className="text-h3 font-semibold text-ink">
            {t("web.sell.ctaTitle")}
          </h2>
          <p className="mt-1 text-body-sm text-ink-2">
            {t("web.sell.ctaBody")}
          </p>
        </div>
        <a href={SELLER_SIGNUP} className={buttonClass({ size: "lg" })}>
          {t("web.sell.start")}
        </a>
      </section>
    </div>
  );
}

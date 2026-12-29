import type { Metadata } from "next";
import Link from "@/components/link";
import {
  ArrowCounterClockwise,
  CaretRight,
  ChatCircleText,
  Lifebuoy,
  Package,
  Scales,
  ShieldCheck,
  Truck,
  XCircle,
} from "@phosphor-icons/react/ssr";
import type { Icon } from "@phosphor-icons/react";
import { safe } from "@toumun/api-client";
import { buttonClass } from "@toumun/ui-web";
import { ReportForm } from "@/components/account/report-form";
import { api } from "@/lib/api";
import { getMe, userApi } from "@/lib/session";
import { PageTransition } from "@/components/page-transition";
import { ConsumerHelplineCard } from "@/components/consumer-helpline";
import { ContactDetails } from "@/components/contact-details";
import { getT } from "@/lib/prefs";
import type { MessageKey } from "@toumun/i18n";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t("footer.helpCentre"),
    description: t("web.help.metaDescription"),
    alternates: { canonical: "/help" },
  };
}

const PANEL = "rounded-md bg-surface shadow-e1 ring-1 ring-line/70";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TOPICS: { href: string; icon: Icon; title: MessageKey; note: MessageKey }[] = [
  { href: "/orders", icon: Package, title: "web.help.track", note: "web.help.trackNote" },
  {
    href: "/legal/returns",
    icon: ArrowCounterClockwise,
    title: "footer.returnsRefunds",
    note: "web.help.returnsNote",
  },
  {
    href: "/legal/cancellation",
    icon: XCircle,
    title: "web.help.cancel",
    note: "web.help.cancelNote",
  },
  { href: "/legal/shipping", icon: Truck, title: "footer.delivery", note: "web.help.deliveryNote" },
  {
    href: "/legal/grievance",
    icon: Scales,
    title: "footer.grievance",
    note: "web.help.grievanceNote",
  },
  {
    href: "/legal/privacy",
    icon: ShieldCheck,
    title: "web.help.privacy",
    note: "web.help.privacyNote",
  },
];

export default async function HelpPage({ searchParams }: PageProps<"/help">) {
  const sp = await searchParams;
  const [me, t, faq] = await Promise.all([
    getMe(),
    getT(),
    safe(api.content.helpArticles({ audience: "customer" })),
  ]);
  const groups = faq.data ?? [];
  const orderParam = typeof sp.order === "string" && UUID.test(sp.order) ? sp.order : null;
  const orders = me ? ((await safe((await userApi()).orders.list({}))).data ?? []) : [];
  const options = orders
    .slice(0, 20)
    .map((o) => ({ id: o.id, label: `${o.orderNo} · ${o.stores.join(", ")}` }));

  return (
    <PageTransition>
      <div className="container-page max-w-5xl flex flex-col gap-3 pt-2.5 sm:pt-4">
        <header className={`${PANEL} flex items-center gap-4 p-4 sm:p-5`}>
          <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-navy">
            <Lifebuoy size={26} aria-hidden />
          </span>
          <div>
            <h1 className="text-h2 font-semibold text-ink sm:text-h1">{t("web.help.title")}</h1>
            <p className="text-body-sm text-ink-2">{t("web.help.intro")}</p>
          </div>
        </header>

        <section aria-labelledby="contact-h" className={`${PANEL} p-4 sm:p-5`}>
          <h2 id="contact-h" className="text-h3 font-semibold text-ink">
            {t("footer.contact")}
          </h2>
          <ContactDetails className="mt-2" />
        </section>

        <nav aria-label={t("web.help.topics")}>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3">
            {TOPICS.map(({ href, icon: I, title, note }) => (
              <li key={href} className="flex">
                <Link
                  href={href}
                  className={`${PANEL} group flex w-full items-center gap-3.5 p-4 transition-shadow hover:shadow-e2`}
                >
                  <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-navy">
                    <I size={20} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-body-sm font-semibold text-ink group-hover:underline">
                      {t(title)}
                    </span>
                    <span className="block text-caption text-ink-3">{t(note)}</span>
                  </span>
                  <CaretRight size={16} aria-hidden className="text-ink-3" />
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {groups.length > 0 ? (
          <section aria-labelledby="faq-h" className={`${PANEL} p-4 sm:p-5`}>
            <h2 id="faq-h" className="text-h3 font-semibold text-ink">
              {t("web.help.faqTitle")}
            </h2>
            <div className="mt-3 grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2">
              {groups.map((g) => (
                <div key={g.category} className="min-w-0">
                  <h3 className="tracking-wide text-caption font-semibold text-ink-3 uppercase">
                    {g.category}
                  </h3>
                  <ul className="mt-1 divide-y divide-line">
                    {g.articles.map((a) => (
                      <li key={a.slug}>
                        <Link
                          href={`/help/${a.slug}`}
                          className="group flex min-h-11 items-center gap-3 py-2.5"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block text-body-sm font-medium text-ink group-hover:underline">
                              {a.title}
                            </span>
                            {a.excerpt ? (
                              <span className="line-clamp-1 block text-caption text-ink-3">
                                {a.excerpt}
                              </span>
                            ) : null}
                          </span>
                          <CaretRight size={14} aria-hidden className="shrink-0 text-ink-3" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <section
          id="report"
          aria-labelledby="report-h"
          className={`${PANEL} scroll-mt-36 p-4 sm:p-5`}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 id="report-h" className="flex items-center gap-2 text-h3 font-semibold text-ink">
              <ChatCircleText size={22} aria-hidden className="text-navy" />{" "}
              {t("footer.reportProblem")}
            </h2>
            {me ? (
              <Link
                href="/account/support"
                className="text-body-sm font-medium text-navy hover:underline"
              >
                {t("web.help.yourTickets")}
              </Link>
            ) : null}
          </div>
          {me ? (
            <ReportForm
              orders={options}
              initialOrderId={
                orderParam && orders.some((o) => o.id === orderParam) ? orderParam : null
              }
              page={orderParam ? `/orders/${orderParam}` : "/help"}
            />
          ) : (
            <div className="flex flex-col items-start gap-3">
              <p className="text-body-sm text-ink-2">{t("web.help.signInBody")}</p>
              <Link href="/account?next=%2Fhelp%23report" className={buttonClass({ size: "md" })}>
                {t("web.help.signInCta")}
              </Link>
            </div>
          )}
        </section>
        <ConsumerHelplineCard className={`${PANEL} p-4 sm:p-5`} />
      </div>
    </PageTransition>
  );
}

import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight } from "@phosphor-icons/react/ssr";
import { DeliveryRules } from "@/components/delivery-rules";
import { HelpLink } from "@/components/help-link";
import { CodForm, DeliveryCharges } from "@/components/settings-forms";
import {
  AppsForm,
  BusinessForm,
  ExpressForm,
  FlagsManager,
  MoneyForm,
  OrdersForm,
} from "@/components/settings-platform";
import { Chip, PageHeader } from "@/components/ui";
import { ago } from "@/lib/format";
import { routeHeader } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.route.settings.title") };

const SECTIONS = [
  "business",
  "money",
  "cod",
  "orders",
  "express",
  "delivery",
  "policies",
  "flags",
  "apps",
  "alerts",
] as const;
type SectionId = (typeof SECTIONS)[number];

const linkClass =
  "inline-flex min-h-11 items-center gap-1.5 rounded-sm border border-control bg-surface px-3.5 text-body-sm font-medium text-ink hover:border-ink hover:bg-sunken";

function Section({
  id,
  intro,
  changed,
  action,
  children,
  flush = false,
}: {
  id: SectionId;
  intro: string;
  changed?: { at: string; by: string | null };
  action?: ReactNode;
  children: ReactNode;
  flush?: boolean;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="min-w-0 scroll-mt-20 rounded-md border border-line bg-surface"
    >
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-3">
        <div className="min-w-0 grow basis-64">
          <h2 id={`${id}-title`} className="text-body font-semibold text-ink">
            {ta(`admin.set.nav.${id}`)}
          </h2>
          <p className="max-w-2xl mt-0.5 text-caption text-ink-3">{intro}</p>
        </div>
        {action ??
          (changed ? (
            <span className="text-caption text-ink-3">
              {changed.by
                ? ta("admin.set.changed", { when: ago(changed.at), who: changed.by })
                : ta("admin.set.changedNoName", { when: ago(changed.at) })}
            </span>
          ) : null)}
      </header>
      <div className={flush ? "" : "p-4"}>{children}</div>
    </section>
  );
}

/** Settings (phase2plan.md 4.15): super admin only. Every save is audited with before and after. */
export default async function SettingsPage() {
  await requirePermission("settings.manage");
  const api = await userApi();
  const [p, legacy, rules, express] = await Promise.all([
    api.admin.platform.get({}),
    api.admin.settings({}),
    api.admin.deliveryFeeRules({}),
    api.admin.delivery.expressSettings({}),
  ]);
  const c = p.changed;
  const changedOf = (...keys: string[]) =>
    keys
      .map((k) => c[k])
      .filter((x): x is { at: string; by: string | null } => Boolean(x))
      .sort((a, b) => b.at.localeCompare(a.at))[0];

  return (
    <>
      <PageHeader
        {...routeHeader("settings")}
        description={ta("admin.set.description")}
        meta={<HelpLink article="admin-settings" topic={ta("admin.route.settings.title")} />}
      />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label={ta("admin.set.sections")} className="lg:sticky lg:top-20 lg:self-start">
          <ul className="-mx-1 flex scrollbar-none gap-1 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible lg:flex-col">
            {SECTIONS.map((id) => (
              <li key={id} className="shrink-0">
                <a
                  href={`#${id}`}
                  className="inline-flex min-h-11 items-center rounded-sm px-3 text-body-sm whitespace-nowrap text-ink-2 hover:bg-sunken hover:text-ink"
                >
                  {ta(`admin.set.nav.${id}`)}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="max-w-5xl flex min-w-0 flex-col gap-5">
          <Section
            id="business"
            intro={ta("admin.set.business.intro")}
            changed={changedOf("platform")}
          >
            <BusinessForm value={p.business} />
          </Section>

          <Section
            id="money"
            intro={ta("admin.set.money.intro")}
            changed={changedOf("payouts", "approvals", "money")}
          >
            <MoneyForm value={p.money} />
          </Section>

          <Section id="cod" intro={ta("admin.settings.cod.enabledHint")} changed={changedOf("cod")}>
            <CodForm cod={legacy.cod} />
          </Section>

          <Section id="orders" intro={ta("admin.set.orders.intro")} changed={changedOf("orders")}>
            <OrdersForm value={p.orders} />
            <div className="mt-5 flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-body-sm font-medium text-ink">
                  {ta("admin.set.orders.returns")}
                </p>
                <p className="text-caption text-ink-3">{ta("admin.set.orders.returnsHint")}</p>
              </div>
              <Link href="/catalogue" className={linkClass}>
                {ta("admin.set.orders.returnsLink")}
                <ArrowRight size={14} aria-hidden />
              </Link>
            </div>
          </Section>

          <Section
            id="express"
            intro={ta("admin.set.express.intro")}
            action={
              <Link href="/delivery" className={linkClass}>
                {ta("admin.set.express.hoursLink")}
                <ArrowRight size={14} aria-hidden />
              </Link>
            }
          >
            <ExpressForm value={express} orders={p.orders} />
          </Section>

          <Section
            id="delivery"
            intro={ta("admin.set.delivery.intro")}
            flush
            action={
              <Link href="/delivery" className={linkClass}>
                {ta("admin.set.delivery.link")}
                <ArrowRight size={14} aria-hidden />
              </Link>
            }
          >
            <p className="border-b border-line px-4 py-3 text-body-sm text-ink-2">
              {ta("admin.settings.deliveryRulesIntro")}
            </p>
            <DeliveryRules rules={rules.rules} zones={rules.zones} stores={rules.stores} />
            <p className="border-y border-line px-4 py-3 text-body-sm text-ink-2">
              {ta("admin.settings.shopChargesIntro")}
            </p>
            <DeliveryCharges rows={legacy.delivery} />
          </Section>

          <Section id="policies" intro={ta("admin.set.policies.intro")}>
            <Link href="/website/pages" className={linkClass}>
              {ta("admin.set.policies.link")}
              <ArrowRight size={14} aria-hidden />
            </Link>
          </Section>

          <Section id="flags" intro={ta("admin.set.flags.intro")}>
            <FlagsManager flags={p.flags} localities={p.localities} />
          </Section>

          <Section
            id="apps"
            intro={ta("admin.set.apps.intro")}
            changed={changedOf("app")}
            action={
              p.apps.maintenance.on ? (
                <Chip tone="warning">{ta("admin.set.apps.liveNow")}</Chip>
              ) : undefined
            }
          >
            <AppsForm value={p.apps} />
          </Section>

          <Section id="alerts" intro={ta("admin.set.alerts.intro")}>
            <Link href="/marketing/notifications" className={linkClass}>
              {ta("admin.set.alerts.link")}
              <ArrowRight size={14} aria-hidden />
            </Link>
          </Section>

          <p className="text-caption text-ink-3">{ta("admin.set.logged")}</p>
        </div>
      </div>
    </>
  );
}

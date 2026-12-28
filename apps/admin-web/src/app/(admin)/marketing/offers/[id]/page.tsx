import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PencilSimple } from "@phosphor-icons/react/ssr";
import { ORPCError } from "@toumun/api-client";
import { buttonClass } from "@toumun/ui-web";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { FieldHint } from "@/components/field-hint";
import { HelpLink } from "@/components/help-link";
import { KpiRow, KpiTile } from "@/components/kpi";
import { OfferActions } from "@/components/marketing/offer-actions";
import { offerTargetText } from "@/components/marketing/offer-bits";
import { OfferForm } from "@/components/marketing/offer-form";
import { discountText, historyInWords, OFFER_STATE, rangeText } from "@/components/marketing/units";
import { Chip, Facts, PageHeader, Thumb } from "@/components/ui";
import { dateTime, money, moneyShort } from "@/lib/format";
import { routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("offers") };

export default async function OfferPage({
  params,
  searchParams,
}: PageProps<"/marketing/offers/[id]">) {
  await requirePermission("marketing.manage");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const api = await userApi();
  const o = await api.admin.offer({ id }).catch((e: unknown) => {
    if (e instanceof ORPCError && (e.status === 404 || e.status === 400)) notFound();
    throw e;
  });
  const crumbs = [{ label: routeTitle("offers"), href: "/marketing/offers" }];
  const editable = o.state !== "archived" && o.state !== "ended";

  if (sp.edit === "1" && editable) {
    const lookups = await api.admin.marketingLookups({});
    return (
      <div className="max-w-5xl mx-auto">
        <PageHeader
          title={ta("admin.offers.form.editTitle", { title: o.title })}
          description={ta("admin.offers.form.editDesc")}
          crumbs={[...crumbs, { label: o.title, href: `/marketing/offers/${o.id}` }]}
        />
        <OfferForm offer={o} lookups={lookups} />
      </div>
    );
  }

  const s = OFFER_STATE[o.state];
  return (
    <DetailLayout
      crumbs={crumbs}
      title={o.title}
      meta={<Chip tone={s.tone}>{s.label}</Chip>}
      help={<HelpLink article="special-offers" topic={routeTitle("offers")} />}
      description={`${discountText(o.kind, o.value, o.maxDiscountPaise)} · ${rangeText(o.startsAt, o.endsAt)}`}
      primaryAction={
        editable ? (
          <Link href={`/marketing/offers/${o.id}?edit=1`} className={buttonClass()}>
            <PencilSimple size={18} aria-hidden />
            {ta("admin.offers.editOffer")}
          </Link>
        ) : undefined
      }
      actions={<OfferActions id={o.id} title={o.title} state={o.state} size="md" />}
      summary={
        <KpiRow>
          <KpiTile label={ta("admin.offers.col.units")} value={o.units.toLocaleString("en-IN")} />
          <KpiTile
            label={ta("admin.offers.col.cost")}
            value={moneyShort(o.discountPaise)}
            hint={ta("admin.offers.paidByUs")}
          />
          <KpiTile
            label={ta("admin.offers.kpi.covers")}
            value={
              o.target === "category"
                ? (o.categoryName ?? "—")
                : o.productCount.toLocaleString("en-IN")
            }
            hint={
              o.target === "category"
                ? ta("admin.offers.form.targetCategory")
                : ta("admin.offers.kpi.products")
            }
          />
        </KpiRow>
      }
      aside={
        <DetailSection title={ta("admin.marketing.details")}>
          <Facts
            cols={1}
            items={[
              {
                label: ta("admin.coupons.col.discount"),
                value: discountText(o.kind, o.value, o.maxDiscountPaise),
              },
              { label: ta("admin.offers.form.target"), value: offerTargetText(o) },
              { label: ta("admin.marketing.starts"), value: dateTime(o.startsAt) },
              { label: ta("admin.marketing.ends"), value: dateTime(o.endsAt) },
              { label: ta("admin.marketing.created"), value: dateTime(o.createdAt) },
            ]}
          />
          <FieldHint className="mt-4">{ta("admin.offers.whoPays")}</FieldHint>
        </DetailSection>
      }
      history={historyInWords(o.history)}
    >
      <DetailSection
        title={
          o.target === "category"
            ? ta("admin.offers.form.targetCategory")
            : ta("admin.offers.form.products")
        }
        flush
      >
        {o.target === "category" ? (
          <p className="px-4 py-4 text-body-sm text-ink-2">
            {ta("admin.offers.categoryBody", { name: o.categoryName ?? "—" })}
          </p>
        ) : o.products.length === 0 ? (
          <p className="px-4 py-6 text-body-sm text-ink-3">{ta("admin.offers.noProducts")}</p>
        ) : (
          <ul className="divide-y divide-line">
            {o.products.map((p) => {
              const after =
                p.pricePaise === null
                  ? null
                  : Math.max(
                      0,
                      o.kind === "percent"
                        ? p.pricePaise -
                            Math.min(
                              Math.round((p.pricePaise * o.value) / 10_000),
                              o.maxDiscountPaise ?? Infinity,
                            )
                        : p.pricePaise - o.value,
                    );
              return (
                <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                  <Thumb imageKey={p.imageKey} size={44} />
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/products/${p.id}`}
                      className="line-clamp-1 text-body-sm font-medium text-ink hover:text-navy hover:underline"
                    >
                      {p.title}
                    </Link>
                    <p className="truncate text-caption text-ink-3">{p.storeName}</p>
                  </div>
                  {p.pricePaise !== null && after !== null ? (
                    <p className="num shrink-0 text-right text-body-sm">
                      <span className="block font-medium text-ink">{money(after)}</span>
                      <span className="block text-caption text-ink-3 line-through">
                        {money(p.pricePaise)}
                      </span>
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </DetailSection>
    </DetailLayout>
  );
}

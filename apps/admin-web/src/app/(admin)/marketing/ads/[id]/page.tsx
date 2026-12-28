import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PencilSimple } from "@phosphor-icons/react/ssr";
import { buttonClass } from "@toumun/ui-web";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { FieldHint } from "@/components/field-hint";
import { HelpLink } from "@/components/help-link";
import { KpiRow, KpiTile } from "@/components/kpi";
import { MediaFrame } from "@/components/media-frame";
import { AdActions } from "@/components/marketing/ad-actions";
import { AdForm } from "@/components/marketing/ad-form";
import {
  AD_KIND_LABEL,
  AD_PLACEMENT_LABEL,
  AD_STATE,
  clickRate,
  historyInWords,
  rangeText,
} from "@/components/marketing/units";
import { Chip, Facts, PageHeader } from "@/components/ui";
import { dateTime, money } from "@/lib/format";
import { routeTitle } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("ads") };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AdPage({ params, searchParams }: PageProps<"/marketing/ads/[id]">) {
  await requirePermission("marketing.manage");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!UUID.test(id)) notFound();
  const api = await userApi();
  // There is no single-advert procedure: the list carries everything (history included).
  const a = (await api.admin.ads({})).items.find((x) => x.id === id);
  if (!a) notFound();
  const crumbs = [{ label: routeTitle("ads"), href: "/marketing/ads" }];
  const editable = a.state !== "ended" && a.state !== "cancelled";

  if (sp.edit === "1" && editable) {
    const [lookups, products] = await Promise.all([
      api.admin.marketingLookups({}),
      a.productId ? api.admin.marketingProducts({ ids: [a.productId] }) : Promise.resolve([]),
    ]);
    return (
      <div className="max-w-5xl mx-auto">
        <PageHeader
          title={ta("admin.ads.form.editTitle", { title: a.title })}
          description={ta("admin.ads.form.editDesc")}
          crumbs={[...crumbs, { label: a.title, href: `/marketing/ads/${a.id}` }]}
        />
        <AdForm ad={a} product={products[0] ?? null} lookups={lookups} />
      </div>
    );
  }

  const s = AD_STATE[a.state];
  return (
    <DetailLayout
      crumbs={crumbs}
      title={a.title}
      meta={<Chip tone={s.tone}>{s.label}</Chip>}
      help={<HelpLink article="advertisements" topic={routeTitle("ads")} />}
      description={`${AD_KIND_LABEL[a.kind]} · ${AD_PLACEMENT_LABEL[a.placement]}`}
      primaryAction={
        editable ? (
          <Link href={`/marketing/ads/${a.id}?edit=1`} className={buttonClass()}>
            <PencilSimple size={18} aria-hidden />
            {ta("admin.ads.editAd")}
          </Link>
        ) : undefined
      }
      actions={<AdActions id={a.id} title={a.title} state={a.state} size="md" />}
      summary={
        <KpiRow>
          <KpiTile label={ta("admin.ads.col.views")} value={a.views.toLocaleString("en-IN")} />
          <KpiTile label={ta("admin.ads.col.clicks")} value={a.clicks.toLocaleString("en-IN")} />
          <KpiTile label={ta("admin.ads.col.rate")} value={clickRate(a.views, a.clicks)} />
          <KpiTile
            label={ta("admin.ads.col.price")}
            value={money(a.pricePaise)}
            hint={ta("admin.ads.priceRecorded")}
          />
        </KpiRow>
      }
      aside={
        <DetailSection title={ta("admin.marketing.details")}>
          <Facts
            cols={1}
            items={[
              { label: ta("admin.ads.form.kind"), value: AD_KIND_LABEL[a.kind] },
              {
                label: ta("admin.ads.subject"),
                value: a.subjectHref ? (
                  <Link href={a.subjectHref} className="text-navy hover:underline">
                    {a.subject}
                  </Link>
                ) : (
                  a.subject
                ),
              },
              { label: ta("admin.ads.col.placement"), value: AD_PLACEMENT_LABEL[a.placement] },
              { label: ta("admin.offers.col.dates"), value: rangeText(a.startsAt, a.endsAt) },
              { label: ta("admin.marketing.created"), value: dateTime(a.createdAt) },
              ...(a.notes ? [{ label: ta("admin.ads.form.notes"), value: a.notes }] : []),
            ]}
          />
          <FieldHint className="mt-4">{ta("admin.ads.sponsoredNote")}</FieldHint>
        </DetailSection>
      }
      history={historyInWords(a.history)}
    >
      <DetailSection title={ta("admin.ads.preview")}>
        <div className={a.kind === "banner" ? "max-w-3xl" : "max-w-48"}>
          <MediaFrame
            src={a.imageKey}
            alt={a.subject}
            ratio={a.kind === "banner" ? "16/5" : "1/1"}
            sizes={a.kind === "banner" ? "(max-width: 768px) 100vw, 768px" : "192px"}
            zoomable={Boolean(a.imageKey)}
          />
        </div>
        <p className="mt-3 text-body-sm text-ink-2">
          {ta("admin.ads.previewBody", {
            placement: AD_PLACEMENT_LABEL[a.placement].toLowerCase(),
          })}
        </p>
      </DetailSection>
    </DetailLayout>
  );
}

import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowSquareOut, Info, Stack } from "@phosphor-icons/react/ssr";
import { buttonClass } from "@toumun/ui-web";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { HelpLink } from "@/components/help-link";
import { KpiRow, KpiTile } from "@/components/kpi";
import { ownStoreCrumbs } from "@/components/own-store/bits";
import { EditDetailsForm } from "@/components/own-store/product-form";
import { HideButton, PublishButton } from "@/components/own-store/status-actions";
import { VariantsPanel } from "@/components/own-store/variants-panel";
import { Facts, ProductChip } from "@/components/ui";
import { date, dateTime, money } from "@/lib/format";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

const HISTORY: Record<string, string> = {
  "own_store.product.create": ta("admin.ownStore.history.create"),
  "own_store.product.publish": ta("admin.ownStore.history.publish"),
  "own_store.product.update": ta("admin.ownStore.history.update"),
  "own_store.product.hide": ta("admin.ownStore.history.hide"),
  "own_store.variant.add": ta("admin.ownStore.history.variantAdd"),
  "own_store.variant.update": ta("admin.ownStore.history.variantUpdate"),
  "own_store.variant.remove": ta("admin.ownStore.history.variantRemove"),
  "own_store.low_stock_level": ta("admin.ownStore.history.lowStock"),
};

export async function generateMetadata({
  params,
}: PageProps<"/own-store/products/[id]">): Promise<Metadata> {
  const { id } = await params;
  const p = await (await userApi()).admin.ownStore.product({ id }).catch(() => null);
  return { title: p?.title ?? ta("admin.ownStore.detail.crumb") };
}

export default async function OwnProductPage({ params }: PageProps<"/own-store/products/[id]">) {
  await requirePermission("catalog.manage");
  const { id } = await params;
  const api = await userApi();
  const [p, categories] = await Promise.all([
    api.admin.ownStore.product({ id }),
    api.admin.ownStore.categories({}),
  ]);

  const live = p.variants.filter((v) => v.isActive);
  const prices = live.map((v) => v.pricePaise);
  const lo = prices.length ? Math.min(...prices) : null;
  const hi = prices.length ? Math.max(...prices) : null;
  const onHand = live.reduce((s, v) => s + v.onHand, 0);
  const held = live.reduce((s, v) => s + v.held, 0);
  const available = live.reduce((s, v) => s + v.available, 0);
  const low = live.some((v) => v.available <= v.lowStockAt);
  const siteHref = `${SITE}/p/${p.slug}`;

  const viewOnSite =
    p.status === "active" ? (
      <a
        href={siteHref}
        target="_blank"
        rel="noreferrer"
        className={buttonClass({ variant: "secondary" })}
      >
        <ArrowSquareOut size={16} aria-hidden />
        {ta("admin.ownStore.detail.viewOnSite")}
      </a>
    ) : null;

  return (
    <DetailLayout
      crumbs={ownStoreCrumbs({
        label: ta("admin.ownStore.nav.products"),
        href: "/own-store/products",
      })}
      title={<span className="break-words">{p.title}</span>}
      meta={<ProductChip status={p.status} />}
      description={ta("admin.ownStore.detail.desc", {
        category: p.categoryName,
        date: date(p.createdAt),
      })}
      help={<HelpLink article="own-store" topic={ta("admin.ownStore.help")} />}
      primaryAction={
        p.status === "active" ? undefined : <PublishButton id={p.id} status={p.status} />
      }
      actions={
        <>
          {viewOnSite}
          {p.status === "active" ? <HideButton id={p.id} title={p.title} /> : null}
        </>
      }
      summary={
        <div className="flex flex-col gap-3">
          {p.status !== "active" ? (
            <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle px-4 py-3 text-body-sm text-ink">
              <Info size={18} aria-hidden className="mt-px shrink-0 text-warning" />
              {ta(
                p.status === "archived"
                  ? "admin.ownStore.detail.hiddenNote"
                  : "admin.ownStore.detail.draftNote",
              )}
            </p>
          ) : null}
          <KpiRow>
            <KpiTile
              label={ta("admin.ownStore.detail.price")}
              value={
                lo === null
                  ? "—"
                  : lo === hi
                    ? money(lo)
                    : ta("admin.ownStore.detail.priceRange", { from: money(lo), to: money(hi!) })
              }
            />
            <KpiTile
              label={ta("admin.ownStore.detail.available")}
              value={available.toLocaleString("en-IN")}
              hint={ta("admin.ownStore.detail.availableHint", {
                onHand: onHand.toLocaleString("en-IN"),
                held: held.toLocaleString("en-IN"),
              })}
              tone={available <= 0 ? "danger" : low ? "warning" : "neutral"}
              href="#variants"
            />
            <KpiTile
              label={ta("admin.ownStore.detail.sold")}
              value={p.stats.soldLast30.toLocaleString("en-IN")}
              hint={ta("admin.ownStore.detail.soldHint", {
                amount: money(p.stats.revenueLast30Paise),
              })}
            />
            <KpiTile
              label={ta("admin.ownStore.detail.rating")}
              value={p.stats.ratingCount ? `${p.stats.ratingAvg.toFixed(1)} ★` : "—"}
              hint={
                p.stats.ratingCount
                  ? ta("admin.ownStore.detail.ratingValue", {
                      avg: p.stats.ratingAvg.toFixed(1),
                      count: p.stats.ratingCount,
                    })
                  : ta("admin.ownStore.detail.noRatings")
              }
            />
          </KpiRow>
        </div>
      }
      aside={
        <>
          <DetailSection title={ta("admin.ownStore.detail.facts")}>
            <Facts
              cols={1}
              items={[
                {
                  label: ta("admin.ownStore.detail.status"),
                  value: <ProductChip status={p.status} />,
                },
                { label: ta("admin.ownStore.detail.category"), value: p.categoryName },
                {
                  label: ta("admin.ownStore.detail.brand"),
                  value: p.brand || ta("admin.ownStore.detail.noBrand"),
                },
                { label: ta("admin.ownStore.detail.origin"), value: p.countryOfOrigin },
                { label: ta("admin.ownStore.detail.added"), value: dateTime(p.createdAt) },
                { label: ta("admin.ownStore.detail.updated"), value: dateTime(p.updatedAt) },
              ]}
            />
          </DetailSection>
          <DetailSection title={ta("admin.ownStore.detail.stockLinks")}>
            <Link
              href="/inventory"
              className={buttonClass({ variant: "secondary", className: "w-full" })}
            >
              <Stack size={16} aria-hidden />
              {ta("admin.ownStore.detail.allStock")}
            </Link>
          </DetailSection>
        </>
      }
      notes={{ entityType: "product", entityId: p.id }}
      history={p.history.map((h) => ({
        ...h,
        action: HISTORY[h.action] ?? h.action.replace(/[._]/g, " "),
      }))}
    >
      <VariantsPanel productId={p.id} variants={p.variants} />
      <EditDetailsForm
        key={p.updatedAt}
        product={{
          id: p.id,
          status: p.status,
          title: p.title,
          categoryId: p.categoryId,
          description: p.description,
          brand: p.brand,
          imageKeys: p.imageKeys,
          specs: p.specs,
          legal: p.legal,
          countryOfOrigin: p.countryOfOrigin,
        }}
        categories={categories}
      />
    </DetailLayout>
  );
}

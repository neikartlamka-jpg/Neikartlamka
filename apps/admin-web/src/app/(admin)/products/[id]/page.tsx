import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowSquareOut,
  CheckSquare,
  Info,
  PencilSimple,
  Recycle,
} from "@phosphor-icons/react/ssr";
import type { AdminProductVersion, ProductReview, ProductVersionFull } from "@toumun/contracts";
import { buttonClass, cn } from "@toumun/ui-web";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { HideProduct, RestoreProduct } from "@/components/product-actions";
import {
  FlagsBox,
  LegalList,
  maskImei,
  ProductGallery,
  SecondHandChip,
  SecondHandFacts,
  SpecsList,
} from "@/components/product-view";
import { Facts, ProductChip, rowClass, Table } from "@/components/ui";
import { date, money } from "@/lib/format";
import { rich } from "@/lib/rich";
import { userApi } from "@/lib/session";

export const metadata: Metadata = { title: ta("admin.prod.detail.metaTitle") };

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

/** The phase-1 product shape → the catalogue one (IMEI masked, never shown in full). */
const toFull = (v: AdminProductVersion): ProductVersionFull => ({
  title: v.title,
  description: v.description,
  categoryId: "",
  categoryName: v.categoryName,
  brand: "",
  imageKeys: v.imageKeys,
  specs: v.specs,
  legal: v.legal,
  countryOfOrigin: v.countryOfOrigin,
  secondHand: v.secondHand
    ? {
        condition: v.secondHand.condition,
        conditionNote: v.secondHand.conditionNote,
        priceWhenNewPaise: v.secondHand.priceWhenNewPaise,
        hasBillAndBox: v.secondHand.hasBillAndBox,
        usedAge: v.secondHand.usedAge,
        warrantyLeft: v.secondHand.warrantyLeft,
        imeiMasked: maskImei(v.secondHand.imei ?? ""),
        ownershipDeclared: v.secondHand.ownershipDeclared,
      }
    : null,
});

export default async function ProductPage({ params }: PageProps<"/products/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const api = (await userApi()).admin;
  const [p, review] = await Promise.all([
    api.product({ id }).catch(() => null),
    api.catalog.review({ id }).catch((): ProductReview | null => null),
  ]);
  if (!p) notFound();

  const v: ProductVersionFull = review?.current ?? { ...toFull(p.current), brand: p.brand ?? "" };
  const waiting = review
    ? review.kind !== "none"
    : p.status === "pending_review" || Boolean(p.pending);
  // Off the site: hidden by the seller (archived) or taken off / not approved by staff (rejected).
  const hidden = p.status === "archived" || p.status === "rejected";
  const canHide = p.status === "active" || p.status === "pending_review";

  const reviewLink = (
    <Link href={`/products/approvals?id=${p.id}`} className={buttonClass({ variant: "primary" })}>
      <CheckSquare size={16} aria-hidden />
      {p.pending || review?.kind === "change"
        ? ta("admin.prod.detail.reviewChange")
        : ta("admin.prod.detail.reviewNew")}
    </Link>
  );
  const editLink = (primary: boolean) => (
    <Link
      href={`/products/${p.id}/edit`}
      className={buttonClass({ variant: primary ? "primary" : "secondary" })}
    >
      <PencilSimple size={16} aria-hidden />
      {ta("admin.prod.detail.edit")}
    </Link>
  );

  return (
    <DetailLayout
      crumbs={[{ href: "/products", label: ta("admin.prod.list.crumb") }]}
      title={<span className="line-clamp-3 break-words">{v.title}</span>}
      meta={
        <span className="flex flex-wrap items-center gap-1.5">
          <ProductChip status={p.status} pending={Boolean(p.pending)} />
          {p.isSecondHand ? <SecondHandChip /> : null}
        </span>
      }
      description={rich(
        ta("admin.prod.detail.description", {
          added: date(p.createdAt),
          changed: date(p.updatedAt),
        }),
        {
          shop: (
            <Link
              href={`/sellers/${p.store.sellerId}`}
              className="font-medium text-navy hover:underline"
            >
              {p.store.name}
            </Link>
          ),
        },
      )}
      primaryAction={
        waiting ? (
          reviewLink
        ) : hidden ? (
          <RestoreProduct id={p.id} size="md" variant="primary" />
        ) : (
          editLink(true)
        )
      }
      actions={
        <>
          {waiting || hidden ? editLink(false) : null}
          {canHide ? <HideProduct id={p.id} title={v.title} size="md" /> : null}
          {p.status === "active" ? (
            <a
              href={`${SITE}/p/${p.slug}`}
              target="_blank"
              rel="noreferrer"
              className={buttonClass({ variant: "ghost" })}
            >
              <ArrowSquareOut size={16} aria-hidden />
              {ta("admin.prod.detail.viewOnStore")}
              <span className="sr-only"> {ta("admin.prod.common.newTab")}</span>
            </a>
          ) : null}
        </>
      }
      summary={
        <div className="flex flex-col gap-3">
          {waiting ? (
            <p className="flex items-start gap-2 rounded-md border border-warning/25 bg-warning-subtle px-4 py-3 text-body-sm text-warning">
              <Info size={18} aria-hidden className="mt-px shrink-0" />
              <span>
                {p.pending || review?.kind === "change"
                  ? ta("admin.prod.detail.changeWaiting")
                  : ta("admin.prod.detail.newWaiting")}{" "}
                <Link href={`/products/approvals?id=${p.id}`} className="font-semibold underline">
                  {ta("admin.prod.detail.openInQueue")}
                </Link>
              </span>
            </p>
          ) : null}
          {p.rejectReason ? (
            <p className="flex items-start gap-2 rounded-md border border-danger/20 bg-danger-subtle px-4 py-3 text-body-sm text-danger">
              <Info size={18} aria-hidden className="mt-px shrink-0" />
              <span className="min-w-0 break-words">
                <span className="font-semibold">
                  {p.status === "rejected"
                    ? ta("admin.prod.detail.rejectedBecause")
                    : ta("admin.prod.detail.lastRejection")}{" "}
                </span>
                {p.rejectReason}
              </span>
            </p>
          ) : null}
          {p.store.sellerStatus !== "active" ? (
            <p className="flex items-start gap-2 rounded-md border border-line bg-surface px-4 py-3 text-body-sm text-ink-2">
              <Info size={18} aria-hidden className="mt-px shrink-0" />
              {ta("admin.prod.detail.shopNotLive")}
            </p>
          ) : null}
          {review?.flags.length ? <FlagsBox flags={review.flags} /> : null}
        </div>
      }
      aside={
        <>
          <DetailSection title={ta("admin.prod.detail.details")} id="facts">
            <Facts
              cols={1}
              items={[
                {
                  label: ta("admin.prod.field.shop"),
                  value: (
                    <Link
                      href={`/sellers/${p.store.sellerId}`}
                      className="font-medium text-navy hover:underline"
                    >
                      {p.store.name}
                    </Link>
                  ),
                },
                { label: ta("admin.prod.field.category"), value: v.categoryName },
                {
                  label: ta("admin.prod.field.brand"),
                  value: v.brand || p.brand || ta("admin.prod.view.noBrand"),
                },
                {
                  label: ta("admin.prod.detail.hsn"),
                  value: p.hsnCode ?? ta("admin.prod.view.notSet"),
                },
                {
                  label: ta("admin.prod.detail.gst"),
                  value: `${(p.gstRateBps / 100).toFixed(p.gstRateBps % 100 ? 1 : 0)}%`,
                },
                {
                  label: ta("admin.prod.detail.sold"),
                  value: ta("admin.prod.detail.units", { count: p.stats.soldCount }),
                },
                {
                  label: ta("admin.prod.detail.rating"),
                  value: p.stats.ratingCount
                    ? ta("admin.prod.detail.ratingValue", {
                        rating: p.stats.ratingAvg.toFixed(1),
                        count: p.stats.ratingCount,
                      })
                    : ta("admin.prod.detail.noRatings"),
                },
              ]}
            />
          </DetailSection>
          {p.status === "active" || hidden ? (
            <DetailSection title={ta("admin.prod.detail.otherProducts")} id="shop">
              <p className="text-body-sm text-ink-2">{ta("admin.prod.detail.otherProductsBody")}</p>
              <Link
                href={`/products?sellerId=${p.store.sellerId}`}
                className="mt-2 inline-flex min-h-11 items-center font-medium text-navy hover:underline"
              >
                {ta("admin.prod.detail.otherProductsLink", { shop: p.store.name })}
              </Link>
            </DetailSection>
          ) : null}
        </>
      }
      notes={{ entityType: "product", entityId: p.id }}
      history={p.history}
    >
      <DetailSection title={ta("admin.prod.field.photos")} id="photos">
        <ProductGallery keys={v.imageKeys} title={v.title} />
      </DetailSection>

      <DetailSection title={ta("admin.prod.field.description")} id="description">
        <p className="max-w-prose text-body-sm break-words whitespace-pre-line text-ink-2">
          {v.description || ta("admin.prod.view.noDescription")}
        </p>
      </DetailSection>

      {v.secondHand ? (
        <DetailSection
          title={
            <span className="inline-flex items-center gap-1.5">
              <Recycle size={16} aria-hidden className="text-navy" />
              {ta("admin.prod.field.secondHand")}
            </span>
          }
          id="second-hand"
        >
          <SecondHandFacts sh={v.secondHand} />
          {v.secondHand.imeiMasked ? (
            <p className="mt-3 text-caption text-ink-3">{ta("admin.prod.detail.imeiHint")}</p>
          ) : null}
        </DetailSection>
      ) : null}

      <div className="grid min-w-0 gap-5 xl:grid-cols-2">
        <DetailSection title={ta("admin.prod.field.specs")} id="specs">
          <SpecsList specs={v.specs} />
        </DetailSection>
        <DetailSection title={ta("admin.prod.field.legal")} id="legal">
          <LegalList legal={v.legal} country={v.countryOfOrigin} />
        </DetailSection>
      </div>

      <DetailSection title={ta("admin.prod.field.variants")} id="variants" flush>
        {p.variants.length === 0 ? (
          <p className="p-4 text-body-sm text-ink-3">{ta("admin.prod.detail.noVariants")}</p>
        ) : (
          <Table
            caption={ta("admin.prod.field.variants")}
            fit
            head={
              <>
                <th scope="col">{ta("admin.prod.col.variant")}</th>
                <th scope="col" className="max-sm:hidden">
                  {ta("admin.prod.col.sku")}
                </th>
                <th scope="col" className="text-right">
                  {ta("admin.prod.col.price")}
                </th>
                <th scope="col" className="text-right">
                  {ta("admin.prod.col.mrp")}
                </th>
                <th scope="col" className="text-right">
                  {ta("admin.prod.col.stock")}
                </th>
              </>
            }
          >
            {p.variants.map((x) => (
              <tr key={x.id} className={rowClass}>
                <td className="break-words">
                  {x.label || ta("admin.prod.view.oneSize")}
                  {!x.isActive ? (
                    <span className="ml-2 text-caption text-ink-3">
                      {ta("admin.prod.detail.notSelling")}
                    </span>
                  ) : null}
                  <span className="font-mono block text-caption text-ink-3 sm:hidden">{x.sku}</span>
                </td>
                <td className="font-mono text-caption text-ink-2 max-sm:hidden">{x.sku}</td>
                <td className="num text-right font-medium">{money(x.pricePaise)}</td>
                <td className="num text-right text-ink-2">{money(x.mrpPaise)}</td>
                <td className={cn("num text-right", x.onHand === 0 && "font-medium text-danger")}>
                  {x.onHand.toLocaleString("en-IN")}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </DetailSection>
    </DetailLayout>
  );
}

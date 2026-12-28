import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DeleteProduct } from "@/components/delete-product";
import { ArrowSquareOut } from "@phosphor-icons/react/ssr";
import { Chip, PageHeader, Panel, type ChipTone } from "@/components/hub";
import { ProductForm } from "@/components/product-form";
import { VariantManager } from "@/components/variant-manager";
import { requirePermission, userApi } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.products.editTitle") };

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const STATUS: Record<string, [string, ChipTone]> = {
  active: [ts("seller.products.statusActive"), "success"],
  pending_review: [ts("seller.products.statusPendingReview"), "warning"],
  rejected: [ts("seller.products.statusRejected"), "danger"],
  archived: [ts("seller.products.statusArchived"), "neutral"],
  draft: [ts("seller.products.statusDraft"), "neutral"],
};

export default async function EditProductPage({ params }: PageProps<"/products/[id]">) {
  await requirePermission("catalog");
  const { id } = await params;
  const api = await userApi();
  const [product, categories] = await Promise.all([
    api.seller.product({ id }).catch(() => null),
    api.seller.categories({}),
  ]);
  if (!product) notFound();

  return (
    <div className="max-w-6xl">
      <PageHeader
        title={product.title}
        crumbs={[{ href: "/products", label: ts("seller.products.title") }]}
        description={ts("seller.products.editDescription")}
      />

      {product.pendingChanges ? (
        <p className="mb-4 rounded-sm bg-warning-subtle p-4 text-body-sm text-warning">
          {ts("seller.products.pendingChangesNote")}
        </p>
      ) : product.status === "rejected" ? (
        <p className="mb-4 rounded-sm bg-danger-subtle p-4 text-body-sm text-danger">
          {product.rejectReason
            ? ts("seller.products.rejectedWithReason", { reason: product.rejectReason })
            : ts("seller.products.rejectedNote")}
        </p>
      ) : product.status === "draft" ? (
        <p className="mb-4 rounded-sm bg-sunken p-4 text-body-sm text-ink-2">
          {ts("seller.products.draftNote")}
        </p>
      ) : product.status === "pending_review" ? (
        <p className="mb-4 rounded-sm bg-sunken p-4 text-body-sm text-ink-2">
          {ts("seller.products.pendingReviewNote")}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
        <div className="flex flex-col gap-4">
          <div className="rounded-sm border border-line bg-surface p-4 md:p-6">
            <ProductForm product={product} categories={categories} />
          </div>
          {product.variants.length ? (
            <div className="rounded-sm border border-line bg-surface p-4 md:p-6">
              <VariantManager
                productId={product.id}
                variants={product.variants}
                used={product.isSecondHand}
              />
            </div>
          ) : null}
        </div>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-20">
          <Panel title={ts("seller.products.listing")} id="listing" bodyClassName="flex flex-col gap-3 p-4 text-body-sm">
            <p className="flex items-center justify-between gap-2">
              <span className="text-ink-2">{ts("seller.products.status")}</span>
              <Chip tone={STATUS[product.status]?.[1] ?? "neutral"}>
                {STATUS[product.status]?.[0] ?? product.status}
              </Chip>
            </p>
            <p className="flex items-center justify-between gap-2">
              <span className="text-ink-2">{ts("seller.products.type")}</span>
              <span className="text-ink">{product.isSecondHand ? ts("seller.products.secondHand") : ts("seller.products.new")}</span>
            </p>
            <p className="flex items-center justify-between gap-2">
              <span className="text-ink-2">{ts("seller.products.photos")}</span>
              <span className="text-ink tabular-nums">{ts("seller.products.photosCount", { count: product.imageKeys.length })}</span>
            </p>
            {product.status === "active" ? (
              <a
                href={`${SITE}/p/${product.slug}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 font-medium text-navy hover:underline"
              >
                <ArrowSquareOut size={16} aria-hidden /> {ts("seller.products.seeOnSite")}
                <span className="sr-only"> {ts("seller.common.opensInNewTab")}</span>
              </a>
            ) : null}
          </Panel>
          <section
            aria-labelledby="remove"
            className="rounded-sm border border-line bg-surface p-4"
          >
            <h2 id="remove" className="text-body-sm font-semibold text-ink">
              {ts("seller.products.removeTitle")}
            </h2>
            {product.canDelete ? (
              <>
                <p className="mt-1 text-body-sm text-ink-2">
                  {ts("seller.products.canDeleteNote")}
                </p>
                <DeleteProduct id={product.id} />
              </>
            ) : (
              <p className="mt-1 text-body-sm text-ink-2">
                {ts("seller.products.cannotDeleteNote")}
              </p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

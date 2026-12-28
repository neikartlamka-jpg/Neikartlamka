import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowRight,
  ArrowSquareOut,
  ClipboardText,
  Eye,
  Info,
  Pause,
  Percent,
  Plus,
  SealCheck,
  Wallet,
} from "@phosphor-icons/react/ssr";
import type { PayoutStatus, SellerProfile } from "@toumun/contracts";
import { feePercentLabel, statusTone, STATUS_LABEL, type OrderStatus } from "@toumun/domain";
import { buttonClass, cn } from "@toumun/ui-web";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { HelpLink } from "@/components/help-link";
import { KpiRow, KpiTile } from "@/components/kpi";
import { KycViewer } from "@/components/kyc-viewer";
import { MediaFrame } from "@/components/media-frame";
import { PAYOUT_TONE, PayoutChip } from "@/components/money/shared";
import { Reveal } from "@/components/reveal";
import { ReactivateSeller, SuspendSeller } from "@/components/seller-actions";
import {
  BUSINESS_LABEL,
  maskPhone,
  minutesText,
  pctText,
  StaffMarker,
} from "@/components/seller-shared";
import { Chip, Facts, PRODUCT_STATUS, ProductChip, SellerChip } from "@/components/ui";
import { date, dateShort, dateTime, money, phone, titleCase } from "@/lib/format";
import { can } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.sellers.detail.metaTitle") };

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WAITING = ["draft", "kyc_pending", "needs_changes"];

const OrderStatusChip = ({ status }: { status: string }) =>
  status in STATUS_LABEL ? (
    <Chip tone={statusTone(status as OrderStatus)}>{STATUS_LABEL[status as OrderStatus]}</Chip>
  ) : (
    <Chip>{titleCase(status)}</Chip>
  );

const linkCls =
  "inline-flex min-h-11 items-center gap-1 rounded-xs text-body-sm font-medium text-navy hover:underline sm:min-h-8";

/**
 * What came off the shop's sales: commission and the payment fee, each with its GST, and TCS/TDS (ADR 017). The
 * payment fee line reads like the seller's own Payments page: "Payment fee (2% of online orders) + GST".
 */
function Deductions({
  d,
  ownStore,
  settings,
}: {
  d: SellerProfile["money"]["deductions"];
  ownStore: boolean;
  settings: boolean;
}) {
  const rows = [
    { label: ta("admin.sel.money.itemsSold"), paise: d.salesPaise, minus: false },
    {
      label: ta("admin.sel.money.commission"),
      paise: d.commissionPaise + d.gstOnCommissionPaise,
      minus: true,
    },
    {
      label:
        d.paymentFeeRateBps == null
          ? ta("admin.sel.money.paymentFeeAnyRate")
          : ta("admin.orders.money.paymentFee", { rate: feePercentLabel(d.paymentFeeRateBps) }),
      paise: d.paymentFeePaise + d.gstOnPaymentFeePaise,
      minus: true,
    },
    { label: ta("admin.sel.money.taxesHeld"), paise: d.taxesHeldPaise, minus: true },
  ];
  return (
    <section aria-labelledby="deductions-title" className="mt-5 min-w-0">
      <h3 id="deductions-title" className="text-body-sm font-semibold text-ink">
        {ta("admin.sel.money.deductions")}
      </h3>
      <p className="text-caption text-ink-3">{ta("admin.sel.money.deductionsHint")}</p>
      <dl className="num max-w-xl mt-2 grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 rounded-sm bg-canvas px-3 py-2.5 text-body-sm">
        {rows.map((r) => (
          <div key={r.label} className="contents">
            <dt className="min-w-0 text-ink-2">{r.label}</dt>
            <dd className={cn("text-right", !r.minus && "font-medium text-ink")}>
              {r.minus && r.paise > 0 ? "−" : ""}
              {money(r.paise)}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 flex flex-wrap items-center gap-x-2 text-caption text-ink-3">
        {ownStore
          ? ta("admin.sel.money.feeOwnStore")
          : d.currentPaymentFeeBps > 0
            ? ta("admin.sel.money.feeNow", { rate: feePercentLabel(d.currentPaymentFeeBps) })
            : ta("admin.sel.money.feeNone")}
        {settings && !ownStore ? (
          <Link href="/settings#money" className="font-medium text-navy hover:underline">
            {ta("admin.sel.money.feeSetting")}
          </Link>
        ) : null}
      </p>
    </section>
  );
}

export default async function SellerPage({ params }: PageProps<"/sellers/[id]">) {
  const staff = await requirePermission("sellers.view");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const api = (await userApi()).admin;
  const [s, p] = await Promise.all([
    api.seller({ id }).catch(() => null),
    api.sellerAdmin.profile({ id }).catch((): SellerProfile | null => null),
  ]);
  if (!s) notFound();

  const name = s.store?.name ?? s.business.displayName;
  const review = can(staff, "sellers.review");
  const waiting = WAITING.includes(s.status);
  const seeCommission = can(staff, "commission.view");
  const seeMoney = can(staff, "money.view");
  const seeSettings = can(staff, "settings.manage");
  const addProducts = can(staff, "catalog.manage");
  const mainStore = p?.stores[0] ?? null;

  const primaryAction = review ? (
    waiting ? (
      <span className="flex min-w-0 flex-col items-end gap-1">
        <Link
          href={`/sellers/approvals?id=${s.id}`}
          className={buttonClass({ variant: "primary" })}
          aria-describedby={p?.registeredByMe ? "self-registered-hint" : undefined}
        >
          <ClipboardText size={18} aria-hidden />
          {ta("admin.sel.detail.reviewApplication")}
        </Link>
        {/* Two-person rule: the API refuses approval by the person who registered the shop. */}
        {p?.registeredByMe ? (
          <span id="self-registered-hint" className="text-caption text-ink-3">
            {ta("admin.sel.q.blockSelfRegistered")}
          </span>
        ) : null}
      </span>
    ) : s.actions.includes("reactivate") ? (
      <ReactivateSeller id={s.id} shop={name} primary />
    ) : undefined
  ) : undefined;

  const actions = (
    <>
      {s.status !== "draft" ? (
        <Link href={`/sellers/${s.id}/view`} className={buttonClass({ variant: "secondary" })}>
          <Eye size={18} aria-hidden />
          {ta("admin.sel.detail.viewAsSeller")}
        </Link>
      ) : null}
      {review && s.actions.includes("suspend") ? <SuspendSeller id={s.id} shop={name} /> : null}
    </>
  );

  return (
    <DetailLayout
      crumbs={[{ href: "/sellers", label: ta("admin.route.sellers.title") }, { label: name }]}
      title={name}
      meta={
        <>
          <SellerChip status={s.status} />
          {p?.registeredBy ? <StaffMarker by={p.registeredBy} /> : null}
          {s.isPlatformOwned ? (
            <span className="text-caption text-ink-3">{ta("admin.sellers.detail.ownStore")}</span>
          ) : null}
        </>
      }
      help={<HelpLink article="sellers" topic={ta("admin.route.sellers.title")} />}
      description={
        s.approvedAt
          ? ta("admin.sellers.detail.descriptionLive", {
              legalName: s.business.legalName,
              applied: date(s.createdAt),
              live: date(s.approvedAt),
            })
          : ta("admin.sellers.detail.description", {
              legalName: s.business.legalName,
              applied: date(s.createdAt),
            })
      }
      primaryAction={primaryAction}
      actions={actions}
      summary={
        <div className="flex min-w-0 flex-col gap-4">
          {s.status === "suspended" ? (
            <div
              role="status"
              className="flex items-start gap-3 rounded-md border border-danger/25 bg-danger-subtle px-4 py-3 text-body-sm text-danger"
            >
              <Pause size={20} weight="fill" aria-hidden className="mt-px shrink-0" />
              <div className="min-w-0">
                <p className="font-semibold">
                  {p?.suspendedAt
                    ? ta("admin.sel.detail.suspendedOn", { date: dateTime(p.suspendedAt) })
                    : ta("admin.sel.detail.suspended")}
                </p>
                {p?.suspendReason ? (
                  <p className="mt-0.5 break-words">
                    {ta("admin.sel.detail.suspendReason", { reason: p.suspendReason })}
                  </p>
                ) : null}
                <p className="mt-0.5 text-ink-2">{ta("admin.sel.detail.suspendedEffect")}</p>
              </div>
            </div>
          ) : null}
          {s.reviewNote && s.status !== "active" && s.status !== "suspended" ? (
            <p className="flex items-start gap-2 rounded-md border border-warning/25 bg-warning-subtle px-4 py-3 text-body-sm text-warning">
              <Info size={18} aria-hidden className="mt-px shrink-0" />
              <span className="min-w-0 break-words">
                <span className="font-semibold">{ta("admin.sellers.detail.noteSent")} </span>
                {s.reviewNote}
              </span>
            </p>
          ) : null}
          {p ? (
            <KpiRow className="md:grid-cols-3 2xl:grid-cols-6">
              <KpiTile label={ta("admin.sel.kpi.orders")} value={p.metrics.orders} />
              <KpiTile label={ta("admin.sel.kpi.orders30d")} value={p.metrics.orders30d} />
              <KpiTile
                label={ta("admin.sel.kpi.returnRate")}
                value={pctText(p.metrics.returnRatePct)}
                tone={(p.metrics.returnRatePct ?? 0) > 10 ? "warning" : "neutral"}
                hint={ta("admin.sel.kpi.returnRateHint")}
              />
              <KpiTile
                label={ta("admin.sel.kpi.cancelRate")}
                value={pctText(p.metrics.cancelRatePct)}
                tone={(p.metrics.cancelRatePct ?? 0) > 10 ? "warning" : "neutral"}
                hint={ta("admin.sel.kpi.cancelRateHint")}
              />
              <KpiTile
                label={ta("admin.sel.kpi.accept")}
                value={minutesText(p.metrics.avgAcceptMinutes)}
                hint={ta("admin.sel.kpi.acceptHint")}
              />
              <KpiTile
                label={ta("admin.sel.kpi.ready")}
                value={minutesText(p.metrics.avgShipMinutes)}
                hint={ta("admin.sel.kpi.readyHint")}
              />
            </KpiRow>
          ) : null}
        </div>
      }
      aside={
        <>
          <DetailSection title={ta("admin.sellers.col.owner")} id="owner">
            <Facts
              cols={1}
              items={[
                { label: ta("admin.orders.customer.name"), value: s.owner.name },
                {
                  label: ta("admin.sellers.detail.signInPhone"),
                  value: s.owner.phone ? (
                    <Reveal
                      masked={maskPhone(s.owner.phone)}
                      entityType="seller"
                      entityId={s.id}
                      field="phone"
                    />
                  ) : (
                    "—"
                  ),
                },
                {
                  label: ta("admin.signin.email"),
                  value: s.business.contactEmail ?? ta("admin.sellers.detail.notGiven"),
                },
                { label: ta("admin.sellers.detail.accountSince"), value: date(s.owner.joinedAt) },
                ...(p?.registeredBy
                  ? [
                      {
                        label: ta("admin.sel.detail.registeredBy"),
                        value: p.registeredBy,
                        hint: p.termsAccepted
                          ? ta("admin.sel.detail.termsYes")
                          : ta("admin.sel.detail.termsNo"),
                      },
                    ]
                  : []),
              ]}
            />
          </DetailSection>
          <DetailSection title={ta("admin.sellers.detail.payouts")} id="payout">
            {s.payout ? (
              <Facts
                cols={1}
                items={[
                  {
                    label:
                      s.payout.method === "bank"
                        ? ta("admin.sellers.detail.bankAccount")
                        : ta("admin.sellers.detail.upiId"),
                    value: (
                      <span className="num inline-flex items-center gap-1.5">
                        {s.payout.masked}
                        {s.payout.verified ? (
                          <SealCheck
                            size={16}
                            weight="fill"
                            className="text-success"
                            aria-label={ta("admin.sellers.detail.verified")}
                          />
                        ) : null}
                      </span>
                    ),
                    hint: s.payout.ifsc
                      ? ta("admin.sellers.detail.ifsc", { ifsc: s.payout.ifsc })
                      : undefined,
                  },
                  { label: ta("admin.sellers.detail.accountHolder"), value: s.payout.holderName },
                  {
                    label: ta("admin.sel.detail.bankCheck"),
                    value: s.payout.verified
                      ? ta("admin.sellers.detail.verified")
                      : ta("admin.sellers.detail.notVerified"),
                  },
                ]}
              />
            ) : (
              <p className="text-body-sm text-ink-3">{ta("admin.sellers.detail.noPayout")}</p>
            )}
          </DetailSection>
          {p?.commission ? (
            <DetailSection title={ta("admin.sel.detail.commission")} id="commission">
              <p className="num text-h3 font-semibold text-ink">
                {p.commission.fixedPaise
                  ? ta("admin.sel.detail.commissionRateFixed", {
                      pct: (p.commission.percentBps / 100).toString(),
                      fixed: money(p.commission.fixedPaise),
                    })
                  : ta("admin.sel.detail.commissionRate", {
                      pct: (p.commission.percentBps / 100).toString(),
                    })}
              </p>
              <p className="mt-0.5 text-caption text-ink-3">
                {ta("admin.sel.detail.commissionScope", { scope: titleCase(p.commission.scope) })}
              </p>
            </DetailSection>
          ) : null}
        </>
      }
      notes={{ entityType: "seller", entityId: s.id }}
      history={s.history}
    >
      <DetailSection title={ta("admin.sellers.detail.business")} id="business">
        <Facts
          cols={3}
          items={[
            { label: ta("admin.sellers.detail.legalName"), value: s.business.legalName },
            { label: ta("admin.sellers.detail.displayName"), value: s.business.displayName },
            {
              label: ta("admin.sellers.detail.businessType"),
              value: BUSINESS_LABEL[s.business.businessType] ?? titleCase(s.business.businessType),
            },
            {
              label: ta("admin.sellers.detail.pan"),
              value: s.business.panLast4 ? (
                <span className="num">•••••{s.business.panLast4}</span>
              ) : (
                ta("admin.sellers.detail.notGiven")
              ),
              hint: s.business.panHolderName
                ? ta("admin.sellers.detail.panHolder", { name: s.business.panHolderName })
                : undefined,
            },
            {
              label: ta("admin.sellers.detail.gstin"),
              value: s.business.gstin ? (
                <span className="num">{s.business.gstin}</span>
              ) : s.business.gstEnrolmentNo ? (
                ta("admin.sellers.detail.gstEnrolment", { no: s.business.gstEnrolmentNo })
              ) : (
                ta("admin.sellers.detail.gstNone")
              ),
            },
          ]}
        />
      </DetailSection>

      <DetailSection title={ta("admin.kyc.papers")} id="papers">
        <KycViewer docs={s.documents} showMissing={waiting} collapsed={!waiting} />
      </DetailSection>

      <DetailSection
        title={ta("admin.sel.detail.stores")}
        id="stores"
        action={
          s.store && s.status === "active" ? (
            <a
              href={`${SITE}/s/${s.store.slug}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-8 items-center gap-1 text-caption font-medium text-navy hover:underline"
            >
              {ta("admin.sellers.detail.viewShop")} <ArrowSquareOut size={12} aria-hidden />
              <span className="sr-only"> {ta("admin.common.opensInNewTab")}</span>
            </a>
          ) : undefined
        }
      >
        {s.store ? (
          <div className="flex min-w-0 flex-col gap-4">
            <Facts
              cols={3}
              items={[
                {
                  label: ta("admin.sellers.detail.shopName"),
                  value: s.store.name,
                  hint: s.store.tagline ?? undefined,
                },
                { label: ta("admin.sellers.detail.shopkeeper"), value: s.store.ownerName },
                {
                  label: ta("admin.sellers.detail.shopPhone"),
                  value: <span className="num">{phone(s.store.phone)}</span>,
                },
                {
                  label: ta("admin.sellers.detail.address"),
                  value: s.store.address,
                },
                {
                  label: ta("admin.sellers.detail.deliversWithin"),
                  value: ta("admin.sellers.detail.km", {
                    km: (s.store.deliveryRadiusM / 1000).toFixed(1),
                  }),
                  hint: ta("admin.sellers.detail.prep", { mins: s.store.prepMinutes }),
                },
                {
                  label: ta("admin.sellers.detail.deliveryCharge"),
                  value: s.store.deliveryFeePaise
                    ? money(s.store.deliveryFeePaise)
                    : ta("admin.delivery.free"),
                  hint: s.store.freeDeliveryAbovePaise
                    ? ta("admin.delivery.freeAboveAmount", {
                        amount: money(s.store.freeDeliveryAbovePaise),
                      })
                    : undefined,
                },
              ]}
            />
            {p && p.stores.length > 1 ? (
              <ul className="divide-y divide-line rounded-sm border border-line">
                {p.stores.map((st) => (
                  <li
                    key={st.id}
                    className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-body-sm"
                  >
                    <span className="min-w-0 break-words">
                      <span className="font-medium text-ink">{st.name}</span>
                      <span className="text-ink-3"> · {st.locality}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <Chip tone={st.isOpen ? "success" : "neutral"}>
                        {st.isOpen ? ta("admin.sel.detail.open") : ta("admin.sel.detail.closed")}
                      </Chip>
                      <span className="num text-caption text-ink-3">
                        {ta("admin.sel.detail.storeProducts", { count: st.products })}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : mainStore ? (
              <p className="flex flex-wrap items-center gap-2 text-caption text-ink-3">
                <Chip tone={mainStore.isOpen ? "success" : "neutral"}>
                  {mainStore.isOpen ? ta("admin.sel.detail.open") : ta("admin.sel.detail.closed")}
                </Chip>
                {ta("admin.sellers.detail.chargesSetBy")}{" "}
                <Link href="/settings#delivery" className="font-medium text-navy hover:underline">
                  {ta("admin.sellers.detail.changeInSettings")}
                </Link>
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-body-sm text-ink-3">{ta("admin.sellers.detail.noShop")}</p>
        )}
      </DetailSection>

      {p ? (
        <DetailSection
          title={ta("admin.sel.detail.products", { count: s.stats.products })}
          id="products"
          action={
            addProducts && mainStore && s.status === "active" ? (
              <Link
                href={`/products/new?store=${mainStore.id}`}
                className={buttonClass({ variant: "secondary" })}
              >
                <Plus size={16} aria-hidden />
                {ta("admin.sel.detail.addProduct")}
              </Link>
            ) : undefined
          }
        >
          {p.products.length ? (
            <>
              <ul className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {p.products.map((pr) => (
                  <li key={pr.id} className="min-w-0">
                    <Link
                      href={`/products/${pr.id}`}
                      className="group flex min-w-0 flex-col gap-1.5 rounded-sm"
                    >
                      <MediaFrame
                        src={pr.imageKey}
                        alt=""
                        ratio="1/1"
                        sizes="(max-width: 640px) 50vw, 240px"
                      />
                      <span className="line-clamp-2 text-body-sm font-medium break-words text-ink group-hover:text-navy group-hover:underline">
                        {pr.title}
                      </span>
                      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        {pr.status in PRODUCT_STATUS ? (
                          <ProductChip status={pr.status} pending={pr.hasPendingChanges} />
                        ) : (
                          <Chip>{titleCase(pr.status)}</Chip>
                        )}
                      </span>
                      <span className="num flex flex-wrap gap-x-2 text-caption text-ink-2">
                        {pr.pricePaise !== null ? <span>{money(pr.pricePaise)}</span> : null}
                        <span className={pr.onHand === 0 ? "text-danger" : "text-ink-3"}>
                          {ta("admin.sel.detail.inStock", { count: pr.onHand })}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              {s.stats.products > p.products.length ? (
                <Link
                  href={`/products?q=${encodeURIComponent(name)}`}
                  className={cn(linkCls, "mt-3")}
                >
                  {ta("admin.sel.detail.allProducts", { count: s.stats.products })}
                  <ArrowRight size={14} aria-hidden />
                </Link>
              ) : null}
            </>
          ) : (
            <p className="text-body-sm text-ink-3">
              {s.status === "active"
                ? ta("admin.sel.detail.noProductsLive")
                : waiting
                  ? ta("admin.sel.detail.noProducts")
                  : ta("admin.sel.detail.noProductsPlain")}
            </p>
          )}
        </DetailSection>
      ) : null}

      {p ? (
        <DetailSection title={ta("admin.sel.detail.orders")} id="orders" flush>
          {p.orders.length ? (
            <ul className="divide-y divide-line">
              {p.orders.map((o) => (
                <li key={o.subOrderNo}>
                  <Link
                    href={`/orders/${o.orderId}`}
                    className="hover:bg-row-hover flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3"
                  >
                    <span className="num min-w-0 flex-1 basis-40 text-body-sm font-medium break-all text-navy">
                      {o.subOrderNo}
                    </span>
                    <OrderStatusChip status={o.status} />
                    <span className="num w-20 text-right text-body-sm text-ink">
                      {money(o.totalPaise)}
                    </span>
                    <span className="num w-24 text-right text-caption text-ink-3">
                      {dateShort(o.placedAt)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-4 text-body-sm text-ink-3">{ta("admin.sel.detail.noOrders")}</p>
          )}
        </DetailSection>
      ) : null}

      {p ? (
        <DetailSection title={ta("admin.sel.detail.money")} id="money">
          <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              {
                label: ta("admin.sel.money.owed"),
                value: money(p.money.owedNowPaise),
                hint: ta("admin.sel.money.owedHint"),
              },
              {
                label: ta("admin.sel.money.earnings"),
                value: money(p.money.earningsPaise),
                hint: ta("admin.sel.money.earningsHint"),
              },
              {
                label: ta("admin.sel.money.ledger"),
                value: money(p.money.ledgerBalancePaise),
                hint: ta("admin.sel.money.ledgerHint"),
              },
            ].map((m) => (
              <div key={m.label} className="min-w-0 rounded-sm border border-line px-3 py-2.5">
                <dt className="text-caption text-ink-3">{m.label}</dt>
                <dd className="num mt-0.5 text-h3 font-semibold text-ink">{m.value}</dd>
                <dd className="text-caption text-ink-3">{m.hint}</dd>
              </div>
            ))}
          </dl>

          <Deductions d={p.money.deductions} ownStore={s.isPlatformOwned} settings={seeSettings} />

          <h3 className="mt-5 text-body-sm font-semibold text-ink">
            {ta("admin.sel.money.holds", { count: p.money.holds.length })}
          </h3>
          {p.money.holds.length ? (
            <ul className="mt-2 divide-y divide-line rounded-sm border border-warning/30 bg-warning-subtle/40">
              {p.money.holds.map((h) => (
                <li key={h.id} className="min-w-0 px-3 py-2.5 text-body-sm">
                  <p className="break-words text-ink">{h.reason}</p>
                  <p className="mt-0.5 text-caption text-ink-3">
                    {[
                      h.subOrderNo
                        ? ta("admin.sel.money.holdOrder", { no: h.subOrderNo })
                        : ta("admin.sel.money.holdAll"),
                      dateTime(h.createdAt),
                      h.createdBy ?? undefined,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-body-sm text-ink-3">{ta("admin.sel.money.noHolds")}</p>
          )}

          <h3 className="mt-5 text-body-sm font-semibold text-ink">
            {ta("admin.sel.money.payouts")}
          </h3>
          {p.money.payouts.length ? (
            <ul className="mt-2 divide-y divide-line rounded-sm border border-line">
              {p.money.payouts.map((po) => (
                <li
                  key={po.id}
                  className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5 text-body-sm"
                >
                  <span className="min-w-0 flex-1 basis-40">
                    {ta("admin.sel.money.period", { date: date(po.periodEnd) })}
                    {po.utr ? (
                      <span className="num block text-caption break-all text-ink-3">
                        {ta("admin.sel.money.utr", { utr: po.utr })}
                      </span>
                    ) : null}
                  </span>
                  {po.status in PAYOUT_TONE ? (
                    <PayoutChip status={po.status as PayoutStatus} />
                  ) : (
                    <Chip>{titleCase(po.status)}</Chip>
                  )}
                  <span className="num w-24 text-right font-medium">{money(po.netPaise)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-body-sm text-ink-3">{ta("admin.sel.money.noPayouts")}</p>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-x-5 border-t border-line pt-3">
            {seeCommission ? (
              <Link href={`/commission?seller=${s.id}`} className={linkCls}>
                <Percent size={14} aria-hidden />
                {ta("admin.sel.detail.commissionLink")}
              </Link>
            ) : null}
            {seeMoney ? (
              <Link href={`/money/payouts?seller=${s.id}`} className={linkCls}>
                <Wallet size={14} aria-hidden />
                {ta("admin.sel.detail.payoutsLink")}
              </Link>
            ) : null}
          </div>
        </DetailSection>
      ) : null}
    </DetailLayout>
  );
}

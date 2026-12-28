import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { Percent } from "@phosphor-icons/react/ssr";
import type { CommissionRuleRow } from "@toumun/contracts";
import { CommissionCalculator } from "@/components/commission/calculator";
import { CommissionRuleActions } from "@/components/commission/rule-actions";
import { CommissionRuleForm } from "@/components/commission/rule-form";
import { rateText, ruleTarget, SCOPE_ORDER } from "@/components/commission/shared";
import { DataTable, tableParams, type Row } from "@/components/data-table";
import { HelpLink } from "@/components/help-link";
import { Chip, FilterTabs, PageHeader, Panel, withParams } from "@/components/ui";
import { dateTime, money } from "@/lib/format";
import { userApi } from "@/lib/session";
import { routeTitle } from "@/lib/routes";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: routeTitle("commission") };

const TABS = ["current", "pending", "retired", "all"] as const;
type Tab = (typeof TABS)[number];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function statusChip(r: CommissionRuleRow, now: number) {
  if (r.status === "retired" || (r.validTo && new Date(r.validTo).getTime() <= now))
    return <Chip>{ta("admin.commission.status.ended")}</Chip>;
  if (r.status === "pending_approval")
    return (
      <Chip tone="warning">
        {r.pendingAction === "replace"
          ? ta("admin.commission.status.changePending")
          : ta("admin.commission.status.pending")}
      </Chip>
    );
  if (r.pendingAction === "end")
    return <Chip tone="warning">{ta("admin.commission.status.endPending")}</Chip>;
  if (r.scheduled) return <Chip tone="info">{ta("admin.commission.status.scheduled")}</Chip>;
  return <Chip tone="success">{ta("admin.commission.status.live")}</Chip>;
}

function dates(r: CommissionRuleRow, now: number) {
  const from =
    r.status === "pending_approval" && new Date(r.validFrom).getTime() <= now
      ? ta("admin.commission.onApproval")
      : dateTime(r.validFrom);
  if (!r.validTo)
    return r.status === "pending_approval" && from === ta("admin.commission.onApproval")
      ? from
      : ta("admin.commission.from", { date: from });
  return ta("admin.commission.fromTo", { from, to: dateTime(r.validTo) });
}

export default async function CommissionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePermission("commission.view");
  const params = tableParams(await searchParams);
  const tab: Tab = TABS.find((t) => t === params.status) ?? "current";
  const sellerId = params.seller && UUID.test(params.seller) ? params.seller : undefined;
  const api = await userApi();
  const data = await api.admin.commission.rules({ status: tab, sellerId });
  const { items, counts, categories, sellers, canManage } = data;
  const shop = sellerId ? sellers.find((s) => s.id === sellerId) : undefined;
  const now = new Date().getTime();
  const byId = new Map(items.map((r) => [r.id, r]));

  const rows: Row[] = items.map((r) => {
    const replaced = r.replacesId ? byId.get(r.replacesId) : undefined;
    return {
      id: r.id,
      label: ruleTarget(r),
      tone: r.status === "pending_approval" ? "warning" : undefined,
      cells: {
        appliesTo: (
          <div className="min-w-0">
            <p className="font-medium break-words text-ink">{ruleTarget(r)}</p>
            <p className="text-caption text-ink-3">{ta(`admin.commission.scope.${r.scope}`)}</p>
            {r.note ? <p className="mt-0.5 text-caption break-words text-ink-2">{r.note}</p> : null}
            {replaced ? (
              <p className="mt-0.5 text-caption text-ink-2">
                {ta("admin.commission.replaces", { rate: rateText(replaced) })}
              </p>
            ) : null}
          </div>
        ),
        rate: <span className="num font-medium">{rateText(r)}</span>,
        limits: (
          <span className="num text-ink-2">
            {r.minPaise == null && r.maxPaise == null
              ? ta("admin.commission.noLimit")
              : `${r.minPaise != null ? money(r.minPaise) : "—"} / ${r.maxPaise != null ? money(r.maxPaise) : "—"}`}
          </span>
        ),
        dates: <span className="text-body-sm text-ink-2">{dates(r, now)}</span>,
        status: (
          <div className="flex flex-col items-start gap-1">
            {statusChip(r, now)}
            {r.status === "pending_approval" && r.createdBy ? (
              <span className="text-caption text-ink-3">
                {ta("admin.commission.askedBy", { name: r.createdBy })}
              </span>
            ) : r.approvedBy ? (
              <span className="text-caption text-ink-3">
                {ta("admin.commission.approvedBy", { name: r.approvedBy })}
              </span>
            ) : null}
          </div>
        ),
        actions: (
          <CommissionRuleActions
            rule={r}
            canManage={canManage}
            categories={categories}
            sellers={sellers}
          />
        ),
      },
    };
  });

  return (
    <>
      <PageHeader
        title={routeTitle("commission")}
        description={ta("admin.commission.intro")}
        meta={<HelpLink article="commission" topic={routeTitle("commission")} />}
        actions={
          canManage ? (
            <CommissionRuleForm categories={categories} sellers={sellers} presetSeller={sellerId} />
          ) : null
        }
      />
      {shop ? (
        <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm border border-line bg-navy-subtle px-4 py-2.5 text-body-sm text-ink">
          <span className="min-w-0 break-words">
            {ta("admin.commission.filteredShop", { name: shop.name })}
          </span>
          <Link
            href={withParams("/commission", {}, { status: tab === "current" ? undefined : tab })}
            className="font-medium text-navy underline-offset-2 hover:underline"
          >
            {ta("admin.commission.clearShop")}
          </Link>
        </p>
      ) : null}
      <div className="grid min-w-0 gap-5 2xl:grid-cols-[minmax(0,1fr)_24rem] 2xl:items-start">
        <div className="min-w-0">
          <DataTable
            id="commission-rules"
            caption={routeTitle("commission")}
            path="/commission"
            params={params}
            views={false}
            tabs={
              <FilterTabs
                label={ta("admin.commission.tabs")}
                tabs={TABS.map((t) => ({
                  href: withParams(
                    "/commission",
                    { seller: sellerId },
                    { status: t === "current" ? undefined : t },
                  ),
                  label: ta(`admin.commission.tab.${t}`),
                  count: t === "all" ? undefined : counts[t],
                  current: tab === t,
                  urgent: t === "pending",
                }))}
              />
            }
            columns={[
              {
                key: "appliesTo",
                header: ta("admin.commission.col.appliesTo"),
                primary: true,
                width: "28%",
              },
              { key: "rate", header: ta("admin.commission.col.rate") },
              { key: "limits", header: ta("admin.commission.col.limits"), hidden: true },
              { key: "dates", header: ta("admin.commission.col.dates") },
              { key: "status", header: ta("admin.commission.col.status") },
              {
                key: "actions",
                header: ta("admin.commission.col.actions"),
                card: "full",
                hideable: false,
                srOnlyHeader: true,
              },
            ]}
            rows={rows}
            empty={{
              icon: <Percent size={40} aria-hidden />,
              title: ta(`admin.commission.empty.${tab === "all" ? "current" : tab}`),
              body: canManage ? ta("admin.commission.emptyBody") : undefined,
            }}
          />
        </div>
        <aside className="grid min-w-0 gap-5 md:grid-cols-2 md:items-start 2xl:sticky 2xl:top-20 2xl:grid-cols-1">
          <Panel id="commission-calc" title={ta("admin.commission.calcTitle")}>
            <CommissionCalculator
              categories={categories}
              sellers={sellers}
              initialSeller={sellerId}
            />
          </Panel>
          <Panel id="commission-order" title={ta("admin.commission.orderTitle")}>
            <p className="text-body-sm text-ink-2">{ta("admin.commission.orderLead")}</p>
            <ol className="mt-3 flex flex-col gap-2.5">
              {SCOPE_ORDER.map((s, i) => (
                <li key={s} className="flex gap-3">
                  <span
                    aria-hidden="true"
                    className="num flex size-6 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-caption font-semibold text-navy"
                  >
                    {i + 1}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-body-sm font-medium text-ink">
                      {ta(`admin.commission.scope.${s}`)}
                    </span>
                    <span className="block text-caption text-ink-2">
                      {ta(`admin.commission.scopeHint.${s}`)}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          </Panel>
        </aside>
      </div>
    </>
  );
}

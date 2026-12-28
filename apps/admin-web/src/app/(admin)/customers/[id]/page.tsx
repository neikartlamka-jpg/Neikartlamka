import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CaretDown, DeviceMobile, Desktop } from "@phosphor-icons/react/ssr";
import type { AdminCustomerDetail } from "@toumun/contracts";
import {
  BlockAccountButton,
  CodBlockButton,
  NewDataRequestButton,
  SignOutButton,
  TestUserButton,
} from "@/components/customer-actions";
import { DetailLayout, DetailSection } from "@/components/detail-layout";
import { HelpLink } from "@/components/help-link";
import { KpiRow, KpiTile } from "@/components/kpi";
import { Reveal } from "@/components/reveal";
import { KindChip, TicketChip } from "@/components/support";
import { Chip, Facts, OrderChip, PaymentChip } from "@/components/ui";
import { ago, date, dateTime, money, titleCase } from "@/lib/format";
import { can } from "@/lib/routes";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.cust.detail.metaTitle") };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DR_STATUS_TONE = {
  open: "warning",
  in_progress: "info",
  completed: "success",
  rejected: "neutral",
} as const;

/** A compact list inside a section: one row per item, wraps on phones, never scrolls sideways. */
/** A list that shows the first `limit` rows and folds the rest under "Show N more" (no JavaScript needed). */
function List({
  children,
  empty,
  limit = 8,
}: {
  children: ReactNode[];
  empty: string;
  limit?: number;
}) {
  if (!children.length) return <p className="px-4 py-5 text-body-sm text-ink-3">{empty}</p>;
  const rest = children.slice(limit);
  return (
    <>
      <ul className="divide-y divide-line">{children.slice(0, limit)}</ul>
      {rest.length ? (
        <details className="group border-t border-line">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 text-body-sm font-medium text-navy hover:bg-sunken/60 focus-visible:bg-sunken/60 [&::-webkit-details-marker]:hidden">
            <CaretDown
              size={16}
              aria-hidden
              className="transition-transform group-open:rotate-180"
            />
            <span className="group-open:hidden">
              {ta("admin.cust.showMore", { count: rest.length })}
            </span>
            <span className="hidden group-open:inline">{ta("admin.cust.showLess")}</span>
          </summary>
          <ul className="divide-y divide-line border-t border-line">{rest}</ul>
        </details>
      ) : null}
    </>
  );
}

function Line({
  main,
  sub,
  end,
  href,
}: {
  main: ReactNode;
  sub?: ReactNode;
  end?: ReactNode;
  href?: string;
}) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body-sm font-medium text-ink">{main}</span>
        {sub ? <span className="block text-caption text-ink-3">{sub}</span> : null}
      </span>
      {end ? (
        <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 text-right">
          {end}
        </span>
      ) : null}
    </>
  );
  return (
    <li>
      {href ? (
        <Link
          href={href}
          className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-sunken/60 focus-visible:bg-sunken/60"
        >
          {body}
        </Link>
      ) : (
        <div className="flex min-h-14 items-center gap-3 px-4 py-2.5">{body}</div>
      )}
    </li>
  );
}

export default async function CustomerPage({ params }: PageProps<"/customers/[id]">) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const staff = await requirePermission("customers.view");
  const c: AdminCustomerDetail | null = await (
    await userApi()
  ).admin.customer
    .detail({ id })
    .catch(() => null);
  if (!c) notFound();
  const manage = can(staff, "customers.manage") && !c.erased;
  const isStaffAccount = c.isStaffOrSeller;

  const meta = (
    <>
      {c.erased ? <Chip tone="neutral">{ta("admin.cust.erased")}</Chip> : null}
      {c.banned && !c.erased ? <Chip tone="danger">{ta("admin.customers.blocked")}</Chip> : null}
      {c.codBlocked || c.codAutoBlocked ? (
        <Chip tone="warning">{ta("admin.customers.codBlocked")}</Chip>
      ) : null}
      {c.isTestUser ? <Chip tone="info">{ta("admin.cust.testAccount")}</Chip> : null}
      {c.roles
        .filter((r) => r !== "customer")
        .map((r) => (
          <Chip key={r} tone="navy">
            {titleCase(r)}
          </Chip>
        ))}
    </>
  );

  return (
    <DetailLayout
      crumbs={[{ label: ta("admin.route.customers.title"), href: "/customers" }]}
      title={c.name}
      meta={meta}
      help={<HelpLink article="customers" topic={ta("admin.route.customers.title")} />}
      description={ta("admin.cust.detail.description", {
        joined: date(c.joinedAt),
        orders: c.stats.orders,
        last: c.stats.lastOrderAt
          ? ago(c.stats.lastOrderAt).toLowerCase()
          : ta("admin.customers.never").toLowerCase(),
      })}
      actions={
        manage ? (
          <>
            <CodBlockButton id={c.id} name={c.name} blocked={c.codBlocked} />
            {!isStaffAccount ? (
              <BlockAccountButton id={c.id} name={c.name} word={c.confirmWord} banned={c.banned} />
            ) : null}
          </>
        ) : undefined
      }
      summary={
        <KpiRow>
          <KpiTile
            label={ta("admin.cust.kpi.orders")}
            value={c.stats.orders.toLocaleString("en-IN")}
            hint={ta("admin.cust.kpi.codOrders", { count: c.stats.codOrders })}
          />
          <KpiTile label={ta("admin.cust.kpi.spent")} value={money(c.stats.spentPaise)} />
          <KpiTile
            label={ta("admin.cust.kpi.refunds")}
            value={money(c.stats.refundsPaise)}
            hint={ta("admin.cust.kpi.returns", { count: c.stats.returns })}
          />
          <KpiTile
            label={ta("admin.cust.kpi.refused")}
            value={c.stats.refusedCod.toLocaleString("en-IN")}
            tone={c.stats.refusedCod > 0 ? "warning" : "neutral"}
            hint={
              c.codAutoBlocked ? ta("admin.cust.kpi.refusedAuto") : ta("admin.cust.kpi.refusedHint")
            }
          />
        </KpiRow>
      }
      aside={
        <>
          <DetailSection title={ta("admin.cust.section.contact")} id="contact">
            <Facts
              cols={1}
              items={[
                {
                  label: ta("admin.cust.col.phone"),
                  value: c.phoneMasked ? (
                    <Reveal
                      masked={c.phoneMasked}
                      entityType="customer"
                      entityId={c.id}
                      field="phone"
                    />
                  ) : (
                    "—"
                  ),
                  hint: c.phoneMasked
                    ? c.phoneVerified
                      ? ta("admin.cust.verified")
                      : ta("admin.cust.notVerified")
                    : undefined,
                },
                {
                  label: ta("admin.cust.email"),
                  value: c.emailMasked ? (
                    <Reveal
                      masked={c.emailMasked}
                      entityType="customer"
                      entityId={c.id}
                      field="email"
                    />
                  ) : (
                    "—"
                  ),
                  hint: c.emailMasked
                    ? c.emailVerified
                      ? ta("admin.cust.verified")
                      : ta("admin.cust.notVerified")
                    : undefined,
                },
                { label: ta("admin.cust.language"), value: c.locale.toUpperCase() },
                { label: ta("admin.cust.joined"), value: dateTime(c.joinedAt) },
              ]}
            />
            <p className="mt-4 text-caption text-ink-3">{ta("admin.reveal.logged")}</p>
          </DetailSection>
          <DetailSection title={ta("admin.cust.section.account")} id="account">
            <Facts
              cols={1}
              items={[
                {
                  label: ta("admin.cust.accountStatus"),
                  value: c.erased
                    ? ta("admin.cust.erasedLong")
                    : c.banned
                      ? ta("admin.cust.blockedBecause", { reason: c.banReason ?? "—" })
                      : ta("admin.cust.canSignIn"),
                },
                {
                  label: ta("admin.cust.section.cod"),
                  value: c.codBlocked
                    ? ta("admin.cust.codOffBecause", { reason: c.codBlockReason ?? "—" })
                    : c.codAutoBlocked
                      ? ta("admin.cust.codOffAuto", { count: c.stats.refusedCod })
                      : ta("admin.cust.codOn"),
                },
                {
                  label: ta("admin.cust.testLabel"),
                  value: c.isTestUser ? ta("admin.cust.testYes") : ta("admin.cust.testNo"),
                },
              ]}
            />
            {isStaffAccount && manage ? (
              <p className="mt-4 text-caption text-ink-3">{ta("admin.cust.staffNote")}</p>
            ) : null}
            {manage && !c.erased ? (
              <div className="mt-4 border-t border-line pt-4">
                <TestUserButton id={c.id} isTest={c.isTestUser} />
              </div>
            ) : null}
          </DetailSection>
          <DetailSection
            title={ta("admin.cust.section.privacy")}
            id="privacy"
            flush
            action={manage ? <NewDataRequestButton userId={c.id} /> : undefined}
          >
            <List empty={ta("admin.cust.privacyEmpty")}>
              {c.dataRequests.map((d) => (
                <Line
                  key={d.id}
                  href={
                    can(staff, "customers.manage") ? `/customers/data-requests/${d.id}` : undefined
                  }
                  main={ta(`admin.dr.kind.${d.kind as "export" | "correction" | "deletion"}`)}
                  sub={ta("admin.cust.privacyDue", { date: date(d.dueAt) })}
                  end={
                    <Chip
                      tone={DR_STATUS_TONE[d.status as keyof typeof DR_STATUS_TONE] ?? "neutral"}
                    >
                      {ta(`admin.dr.status.${d.status as keyof typeof DR_STATUS_TONE}`)}
                    </Chip>
                  }
                />
              ))}
            </List>
          </DetailSection>
        </>
      }
      notes={{ entityType: "customer", entityId: c.id }}
      history={c.history}
    >
      <DetailSection title={ta("admin.cust.section.orders")} id="orders" flush>
        <List empty={ta("admin.cust.ordersEmpty")} limit={10}>
          {c.orders.map((o) => (
            <Line
              key={o.id}
              href={`/orders/${o.id}`}
              main={<span className="num">{o.orderNo}</span>}
              sub={
                <>
                  {o.placedAt ? dateTime(o.placedAt) : ta("admin.cust.notPlaced")}
                  {o.shops.length ? ` · ${o.shops.map((s) => s.name).join(", ")}` : ""}
                </>
              }
              end={
                <>
                  <span className="num w-full text-body-sm font-medium text-ink sm:w-auto">
                    {money(o.totalPaise)}
                  </span>
                  {o.shops[0] ? <OrderChip status={o.shops[0].status} /> : null}
                  <span className="max-sm:hidden">
                    <PaymentChip status={o.paymentStatus} />
                  </span>
                </>
              }
            />
          ))}
        </List>
      </DetailSection>

      <DetailSection title={ta("admin.cust.section.addresses")} id="addresses" flush>
        <List empty={ta("admin.cust.addressesEmpty")}>
          {c.addresses.map((a) => (
            <li
              key={a.id}
              className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:gap-4"
            >
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-body-sm font-medium text-ink">
                  {a.name}
                  {a.label ? <Chip tone="neutral">{a.label}</Chip> : null}
                  {a.isDefault ? <Chip tone="navy">{ta("admin.cust.defaultAddress")}</Chip> : null}
                </p>
                <p className="text-caption text-ink-3">{a.area}</p>
              </div>
              <div className="flex min-w-0 flex-col gap-1 sm:max-w-[55%] sm:items-end">
                <Reveal
                  masked={a.lineMasked}
                  entityType="address"
                  entityId={a.id}
                  field="address"
                  multiline
                />
                {a.phoneMasked ? (
                  <Reveal
                    masked={a.phoneMasked}
                    entityType="address"
                    entityId={a.id}
                    field="phone"
                  />
                ) : null}
              </div>
            </li>
          ))}
        </List>
      </DetailSection>

      <DetailSection title={ta("admin.cust.section.returns")} id="returns" flush>
        <List empty={ta("admin.cust.returnsEmpty")}>
          {[
            ...c.returns.map((r) => (
              <Line
                key={r.id}
                href={`/orders/${r.orderId}`}
                main={ta("admin.cust.returnLine", { order: r.subOrderNo })}
                sub={`${titleCase(r.reason)} · ${date(r.createdAt)}`}
                end={<Chip tone="neutral">{titleCase(r.status)}</Chip>}
              />
            )),
            ...c.refunds.map((r) => (
              <Line
                key={r.id}
                href={`/orders/${r.orderId}`}
                main={ta("admin.cust.refundLine", {
                  amount: money(r.amountPaise),
                  order: r.subOrderNo,
                })}
                sub={`${r.reason} · ${date(r.createdAt)}`}
                end={
                  <Chip
                    tone={
                      r.status === "processed"
                        ? "success"
                        : r.status === "failed" || r.status === "rejected"
                          ? "danger"
                          : "warning"
                    }
                  >
                    {titleCase(r.status)}
                  </Chip>
                }
              />
            )),
          ]}
        </List>
      </DetailSection>

      <DetailSection title={ta("admin.cust.section.codIssues")} id="cod" flush>
        <List empty={ta("admin.cust.codEmpty")}>
          {c.codHistory.map((x) => (
            <Line
              key={x.subOrderNo}
              href={`/orders/${x.orderId}`}
              main={<span className="num">{x.subOrderNo}</span>}
              sub={`${x.storeName} · ${dateTime(x.at)}`}
              end={
                <>
                  <span className="num text-body-sm">{money(x.totalPaise)}</span>
                  <OrderChip status={x.status} />
                </>
              }
            />
          ))}
        </List>
      </DetailSection>

      <DetailSection
        title={ta("admin.cust.section.devices")}
        id="devices"
        flush
        action={
          manage && c.sessions.length ? (
            <SignOutButton id={c.id} label={ta("admin.cust.signOut.all")} compact />
          ) : undefined
        }
      >
        <List empty={ta("admin.cust.devicesEmpty")} limit={6}>
          {[
            ...c.sessions.map((s) => (
              <Line
                key={s.id}
                main={
                  <span className="flex items-center gap-2">
                    <Desktop size={18} aria-hidden className="shrink-0 text-ink-3" />
                    {s.device}
                  </span>
                }
                sub={ta("admin.cust.sessionLine", {
                  active: ago(s.lastActiveAt),
                  since: date(s.createdAt),
                  ip: s.ipMasked ?? "—",
                })}
                end={
                  manage ? (
                    <SignOutButton
                      id={c.id}
                      sessionId={s.id}
                      label={ta("admin.cust.signOut.one")}
                      compact
                    />
                  ) : undefined
                }
              />
            )),
            ...c.devices.map((d) => (
              <Line
                key={d.id}
                main={
                  <span className="flex items-center gap-2">
                    <DeviceMobile size={18} aria-hidden className="shrink-0 text-ink-3" />
                    {ta("admin.cust.appLine", {
                      app: titleCase(d.app),
                      platform: d.platform === "ios" ? "iOS" : "Android",
                    })}
                  </span>
                }
                sub={ta("admin.cust.appSub", {
                  version: d.appVersion ?? "—",
                  seen: d.lastSeenAt ? ago(d.lastSeenAt) : "—",
                })}
              />
            )),
          ]}
        </List>
      </DetailSection>

      <DetailSection title={ta("admin.cust.section.tickets")} id="tickets" flush>
        <List empty={ta("admin.cust.ticketsEmpty")}>
          {c.tickets.map((t) => (
            <Line
              key={t.id}
              href={
                t.kind === "grievance"
                  ? `/support/grievances/${t.id}`
                  : t.kind === "dispute"
                    ? `/support/disputes/${t.id}`
                    : `/support/${t.id}`
              }
              main={t.subject}
              sub={`${t.ticketNo} · ${date(t.createdAt)}`}
              end={
                <>
                  <KindChip kind={t.kind} />
                  <TicketChip status={t.status} />
                </>
              }
            />
          ))}
        </List>
      </DetailSection>
    </DetailLayout>
  );
}

import type { Metadata } from "next";
import Link from "@/components/link";
import type { Tone } from "@toumun/ui-web";
import { Badge, EmptyState } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import { AccountShell, dateFmt, PANEL } from "@/components/account/account-shell";
import { requireMe, userApi } from "@/lib/session";
import { richText } from "@/lib/rich-text";

import { getT } from "@/lib/prefs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("account.refunds"), robots: { index: false } };
}

const TONE: Record<string, Tone> = {
  awaiting_approval: "info",
  pending: "navy",
  processed: "success",
  failed: "warning",
  rejected: "danger",
};

export default async function RefundsPage() {
  await requireMe("/account/refunds");
  const t = await getT();
  const { items, pendingPaise, refundedPaise } = await (await userApi()).account.refunds({});
  return (
    <AccountShell
      active="refunds"
      title={t("account.refunds")}
      intro={t("web.account.refunds.intro")}
    >
      <dl className="grid grid-cols-2 gap-2 sm:gap-3">
        <div className={`${PANEL} p-4`}>
          <dt className="text-caption text-ink-3">{t("web.account.refunds.onTheWay")}</dt>
          <dd className="text-h2 font-semibold text-ink tabular-nums">{formatINR(pendingPaise)}</dd>
        </div>
        <div className={`${PANEL} p-4`}>
          <dt className="text-caption text-ink-3">{t("web.account.refunds.refundedSoFar")}</dt>
          <dd className="text-h2 font-semibold text-success tabular-nums">
            {formatINR(refundedPaise)}
          </dd>
        </div>
      </dl>
      {items.length === 0 ? (
        <EmptyState
          className={PANEL}
          title={t("web.account.refunds.empty")}
          body={t("web.account.refunds.emptyBody")}
        />
      ) : (
        <ul className={`${PANEL} divide-y divide-line`}>
          {items.map((r) => (
            <li key={r.id} className="flex flex-col gap-1 p-4 sm:px-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-body font-semibold text-ink tabular-nums">
                  {formatINR(r.amountPaise)}
                </p>
                <Badge tone={TONE[r.status] ?? "neutral"}>{r.statusLabel}</Badge>
              </div>
              <p className="text-body-sm text-ink-2 tabular-nums">
                {richText(
                  t("web.account.refunds.line", {
                    store: r.storeName,
                    date: dateFmt.format(new Date(r.createdAt)),
                  }),
                  {
                    order: (
                      <Link
                        href={`/orders/${r.orderId}`}
                        className="font-medium text-ink hover:underline"
                      >
                        {t("web.account.order", { orderNo: r.subOrderNo })}
                      </Link>
                    ),
                  },
                )}
              </p>
              <p className="text-body-sm text-ink-2">{r.note}</p>
              <p className="text-caption text-ink-3">
                {t("web.account.reason", { reason: r.reason })}
              </p>
            </li>
          ))}
        </ul>
      )}
    </AccountShell>
  );
}

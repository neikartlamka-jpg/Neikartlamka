import type { Metadata } from "next";
import Link from "@/components/link";
import type { Tone } from "@toumun/ui-web";
import { Badge, EmptyState } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import { AccountShell, dateFmt, dateTimeFmt, PANEL } from "@/components/account/account-shell";
import { requireMe, userApi } from "@/lib/session";
import { getT } from "@/lib/prefs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("account.payments"), robots: { index: false } };
}

const TONE: Record<string, Tone> = {
  paid: "success",
  cod_collected: "success",
  cod_pending: "info",
  pending: "warning",
  failed: "danger",
  refunded: "neutral",
  partially_refunded: "neutral",
};

export default async function PaymentsPage() {
  await requireMe("/account/payments");
  const t = await getT();
  const orders = await (await userApi()).account.payments({});
  return (
    <AccountShell
      active="payments"
      title={t("account.payments")}
      intro={t("web.account.payments.intro")}
    >
      {orders.length === 0 ? (
        <EmptyState
          className={PANEL}
          title={t("web.account.payments.empty")}
          body={t("web.account.payments.emptyBody")}
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {orders.map((o) => (
            <li key={o.orderId} className={`${PANEL} p-4 sm:px-5`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <Link
                    href={`/orders/${o.orderId}`}
                    className="text-body font-semibold text-ink tabular-nums hover:underline"
                  >
                    {t("web.account.order", { orderNo: o.orderNo })}
                  </Link>
                  <p className="text-caption text-ink-3">
                    {dateFmt.format(new Date(o.placedAt))} ·{" "}
                    {o.method === "cod" ? t("checkout.cod") : t("web.account.payments.paidOnline")}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-body font-semibold text-ink tabular-nums">
                    {formatINR(o.totalPaise)}
                  </span>
                  <Badge tone={TONE[o.status] ?? "neutral"}>{o.statusLabel}</Badge>
                </div>
              </div>
              {o.refundedPaise > 0 ? (
                <p className="mt-1 text-body-sm text-success tabular-nums">
                  {t("web.account.payments.refunded", { amount: formatINR(o.refundedPaise) })}
                </p>
              ) : null}
              {o.attempts.length ? (
                <table className="mt-3 w-full text-left text-body-sm">
                  <caption className="sr-only">
                    {t("web.account.payments.attempts", { orderNo: o.orderNo })}
                  </caption>
                  <thead className="text-caption text-ink-3">
                    <tr>
                      <th className="py-1 font-medium">{t("web.account.payments.when")}</th>
                      <th className="py-1 font-medium">{t("web.account.payments.method")}</th>
                      <th className="py-1 font-medium">{t("web.account.payments.amount")}</th>
                      <th className="py-1 text-right font-medium">
                        {t("web.account.payments.result")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line border-t border-line">
                    {o.attempts.map((a) => (
                      <tr key={a.id}>
                        <td className="py-1.5 text-ink-2 tabular-nums">
                          {dateTimeFmt.format(new Date(a.createdAt))}
                        </td>
                        <td className="py-1.5 text-ink-2 capitalize">
                          {a.method ??
                            (a.provider === "simulator"
                              ? t("web.account.payments.testPayment")
                              : t("web.account.payments.online"))}
                        </td>
                        <td className="py-1.5 text-ink tabular-nums">{formatINR(a.amountPaise)}</td>
                        <td className="py-1.5 text-right text-ink-2">
                          {a.statusLabel}
                          {a.failureReason ? (
                            <span className="block text-caption text-ink-3">{a.failureReason}</span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </AccountShell>
  );
}

import type { Metadata } from "next";
import Image from "@/components/img";
import Link from "@/components/link";
import type { Tone } from "@toumun/ui-web";
import { Badge, EmptyState } from "@toumun/ui-web";
import { AccountShell, dateFmt, PANEL } from "@/components/account/account-shell";
import { requireMe, userApi } from "@/lib/session";
import { en, type MessageKey, type Translate } from "@toumun/i18n";
import { richText } from "@/lib/rich-text";

import { getT } from "@/lib/prefs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("account.returns"), robots: { index: false } };
}

/** Shared reason label for a known code; the code in plain words otherwise. */
function reasonText(t: Translate, code: string): string {
  const key = `returnReason.${code}`;
  return key in en ? t(key as MessageKey) : code.replaceAll("_", " ");
}

const TONE: Record<string, Tone> = {
  requested: "info",
  approved: "navy",
  picked: "navy",
  received: "navy",
  refunded: "success",
  rejected: "danger",
};

export default async function ReturnsPage() {
  await requireMe("/account/returns");
  const t = await getT();
  const returns = await (await userApi()).account.returns({});
  return (
    <AccountShell
      active="returns"
      title={t("account.returns")}
      intro={t("web.account.returns.intro")}
    >
      {returns.length === 0 ? (
        <EmptyState
          className={PANEL}
          title={t("web.account.returns.empty")}
          body={t("web.account.returns.emptyBody")}
          action={
            <Link href="/orders" className="font-medium text-navy hover:underline">
              {t("web.account.goToOrders")}
            </Link>
          }
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {returns.map((r) => (
            <li key={r.id} className={`${PANEL} p-4 sm:p-5`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-body-sm text-ink-2 tabular-nums">
                  {richText(
                    t("web.account.returns.line", {
                      store: r.storeName,
                      date: dateFmt.format(new Date(r.createdAt)),
                    }),
                    {
                      order: (
                        <Link
                          href={`/orders/${r.orderId}`}
                          className="font-semibold text-ink hover:underline"
                        >
                          {t("web.account.order", { orderNo: r.subOrderNo })}
                        </Link>
                      ),
                    },
                  )}
                </p>
                <Badge tone={TONE[r.status] ?? "neutral"}>{r.statusLabel}</Badge>
              </div>
              <ul className="mt-3 flex flex-col gap-2">
                {r.items.map((i, k) => (
                  <li key={k} className="flex items-center gap-3">
                    <span className="relative size-12 shrink-0 overflow-hidden rounded-sm bg-sunken">
                      {i.imageKey ? (
                        <Image src={i.imageKey} alt="" fill sizes="48px" className="object-cover" />
                      ) : null}
                    </span>
                    <span className="text-body-sm text-ink">
                      {i.title} <span className="text-ink-3">× {i.qty}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-body-sm text-ink-2">
                {r.note
                  ? t("web.account.returns.reasonWithNote", {
                      reason: reasonText(t, r.reasonCode),
                      note: r.note,
                    })
                  : t("web.account.reason", { reason: reasonText(t, r.reasonCode) })}
              </p>
              {r.decisionNote ? (
                <p className="mt-1 text-body-sm text-ink-2">
                  {t("web.account.returns.fromShop", { note: r.decisionNote })}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </AccountShell>
  );
}

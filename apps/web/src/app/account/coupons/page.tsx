import type { Metadata } from "next";
import Link from "@/components/link";
import { Ticket } from "@phosphor-icons/react/ssr";
import { Badge, EmptyState } from "@toumun/ui-web";
import { AccountShell, dateFmt, PANEL } from "@/components/account/account-shell";
import { CopyCode } from "@/components/copy-code";
import { requireMe, userApi } from "@/lib/session";
import { getT } from "@/lib/prefs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("account.coupons"), robots: { index: false } };
}

export default async function CouponsPage() {
  await requireMe("/account/coupons");
  const t = await getT();
  const coupons = await (await userApi()).account.coupons({});
  return (
    <AccountShell
      active="coupons"
      title={t("account.coupons")}
      intro={t("web.account.coupons.intro")}
    >
      {coupons.length === 0 ? (
        <EmptyState
          className={PANEL}
          title={t("web.account.coupons.empty")}
          body={t("web.account.coupons.emptyBody")}
        />
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 sm:gap-3">
          {coupons.map((c) => (
            <li key={c.code} className={`${PANEL} flex gap-3 p-4`}>
              <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-navy">
                <Ticket size={22} aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-body font-semibold text-ink">{c.title}</p>
                <p className="text-body-sm text-ink-2">{c.summary}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <CopyCode code={c.code} />
                  {c.firstOrderOnly ? (
                    <Badge tone="navy">{t("web.account.coupons.firstOrder")}</Badge>
                  ) : null}
                  {c.store ? (
                    <Link
                      href={`/s/${c.store.slug}`}
                      className="text-caption font-medium text-navy hover:underline"
                    >
                      {t("web.account.coupons.onlyAt", { store: c.store.name })}
                    </Link>
                  ) : null}
                </div>
                <p className="mt-2 text-caption text-ink-3">
                  {t("web.account.coupons.uses", { count: c.usesLeft })}
                  {c.validTo
                    ? ` · ${t("web.account.coupons.until", { date: dateFmt.format(new Date(c.validTo)) })}`
                    : ""}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </AccountShell>
  );
}

import Link from "@/components/link";
import type { ReactNode } from "react";
import { CaretRight, Lifebuoy } from "@phosphor-icons/react/ssr";
import { cn } from "@toumun/ui-web";
import { ACCOUNT_LINKS, accountLinkText, type AccountLinkKey } from "@/lib/account-links";
import { getT } from "@/lib/prefs";
import { ACCOUNT_ICONS } from "./account-icons";

/** Breadcrumb, a sticky account menu on wide screens, and the page's own header and content. */
export async function AccountShell({
  active,
  title,
  intro,
  action,
  children,
}: {
  active: AccountLinkKey;
  title: string;
  intro?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const t = await getT();
  return (
    <div className="container-page max-w-6xl flex flex-col gap-3 pt-2.5 sm:pt-3">
      <nav aria-label={t("web.account.breadcrumb")}>
        <ol className="flex items-center gap-1 text-caption text-ink-2 sm:text-body-sm">
          <li>
            <Link href="/account" className="hover:text-ink hover:underline">
              {t("account.yours")}
            </Link>
          </li>
          <li className="flex items-center gap-1">
            <CaretRight size={12} aria-hidden className="text-ink-3" />
            <span aria-current="page" className="text-ink">
              {title}
            </span>
          </li>
        </ol>
      </nav>
      <div className="grid items-start gap-3 lg:grid-cols-[15rem_1fr]">
        <nav
          aria-label={t("account.menu")}
          className="sticky top-32 hidden rounded-md bg-surface p-2 shadow-e1 ring-1 ring-line/70 lg:block"
        >
          <ul className="flex flex-col">
            {ACCOUNT_LINKS.map((l) => {
              const I = ACCOUNT_ICONS[l.key];
              const on = l.key === active;
              return (
                <li key={l.key}>
                  <Link
                    href={l.href}
                    aria-current={on ? "page" : undefined}
                    className={cn(
                      "flex min-h-10 items-center gap-2.5 rounded-sm px-2.5 text-body-sm transition-colors",
                      on
                        ? "bg-navy-subtle font-semibold text-navy"
                        : "text-ink-2 hover:bg-sunken hover:text-ink",
                    )}
                  >
                    <I size={18} aria-hidden weight={on ? "fill" : "regular"} />
                    {accountLinkText(t, l.key).title}
                  </Link>
                </li>
              );
            })}
            <li className="mt-1 border-t border-line pt-1">
              <Link
                href="/help#report"
                className="flex min-h-10 items-center gap-2.5 rounded-sm px-2.5 text-body-sm text-ink-2 hover:bg-sunken hover:text-ink"
              >
                <Lifebuoy size={18} aria-hidden /> {t("footer.reportProblem")}
              </Link>
            </li>
          </ul>
        </nav>
        <div className="flex min-w-0 flex-col gap-3">
          <header className="flex flex-wrap items-start justify-between gap-3 rounded-md bg-surface px-4 py-4 shadow-e1 ring-1 ring-line/70 sm:px-5">
            <div className="min-w-0">
              <h1 className="text-h2 font-semibold text-ink sm:text-h1">{title}</h1>
              {intro ? <p className="mt-1 text-body-sm text-ink-2">{intro}</p> : null}
            </div>
            {action}
          </header>
          {children}
        </div>
      </div>
    </div>
  );
}

export const PANEL = "rounded-md bg-surface shadow-e1 ring-1 ring-line/70";

export const dateFmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Asia/Kolkata",
});
export const dateTimeFmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Asia/Kolkata",
});

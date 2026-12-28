import type { Metadata } from "next";
import Image from "@/components/img";
import Link from "@/components/link";
import {
  ArrowCounterClockwise,
  CaretRight,
  ClockCounterClockwise,
  HandCoins,
  MapPinLine,
  Package,
  Question,
  ShieldCheck,
  Storefront,
} from "@phosphor-icons/react/ssr";
import type { Icon } from "@phosphor-icons/react";
import { safe } from "@toumun/api-client";
import { statusTone } from "@toumun/domain";
import { Avatar, Badge } from "@toumun/ui-web";
import { formatINR } from "@toumun/utils/money";
import type { MessageKey } from "@toumun/i18n";
import { formatPhone } from "@toumun/utils/phone";
import { AuthShell } from "@/components/account/auth-shell";
import { SignIn } from "@/components/account/sign-in";
import { ACCOUNT_ICONS } from "@/components/account/account-icons";
import { SignOutButton } from "@/components/account/sign-out";
import { ACCOUNT_LINKS, accountLinkText } from "@/lib/account-links";
import { getT } from "@/lib/prefs";
import { getMe, safeNext, userApi } from "@/lib/session";
import { StatusText } from "@/components/status-text";
import { GOOGLE_NEW_ACCOUNT } from "@/lib/auth-client";
import { PageTransition } from "@/components/page-transition";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("account.yours"), robots: { index: false } };
}

async function authOptions(): Promise<{ google: boolean; turnstileSiteKey: string | null }> {
  try {
    const r = await fetch(`${process.env.API_URL ?? "http://localhost:4000"}/auth/options`, {
      next: { revalidate: 300 },
    });
    const o = (await r.json()) as { google?: boolean; turnstileSiteKey?: string | null };
    return { google: Boolean(o.google), turnstileSiteKey: o.turnstileSiteKey ?? null };
  } catch {
    return { google: false, turnstileSiteKey: null };
  }
}

const BENEFITS = [
  { icon: Package, title: "web.account.benefit.track", body: "web.account.benefit.trackBody" },
  {
    icon: MapPinLine,
    title: "web.account.benefit.checkout",
    body: "web.account.benefit.checkoutBody",
  },
  { icon: HandCoins, title: "web.account.benefit.cod", body: "web.account.benefit.codBody" },
  {
    icon: ArrowCounterClockwise,
    title: "web.account.benefit.returns",
    body: "web.account.benefit.returnsBody",
  },
] as const satisfies readonly { icon: Icon; title: MessageKey; body: MessageKey }[];

/** Cash-on-delivery limit shown in the benefits list. */
const COD_LIMIT_PAISE = 300_000;

const dateFmt = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  timeZone: "Asia/Kolkata",
});

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  const [me, t] = await Promise.all([getMe(), getT()]);

  // Signed out, no name yet, or the terms changed since they last agreed: the sign-in card handles each.
  if (!me || !me.name || me.consentRequired) {
    const { google, turnstileSiteKey } = await authOptions();
    const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
    const tab = one(sp.tab) === "email" ? "email" : "phone";
    const mode = one(sp.mode) === "signup" ? "signup" : "signin";
    return (
      <PageTransition>
        <AuthShell
          aside={
            <aside aria-labelledby="why" className="lg:sticky lg:top-36 lg:w-[22rem] lg:pt-2">
              <h2 id="why" className="text-body font-semibold text-ink lg:text-h3">
                {t("web.account.withAccount")}
              </h2>
              {/* Phones: two short lines. Desktop: the full list beside the card. */}
              <p className="mt-1 text-body-sm text-ink-2 lg:hidden">
                {t("web.account.benefitsShort")}
              </p>
              <ul className="mt-5 hidden flex-col gap-5 lg:flex">
                {BENEFITS.map(({ icon: I, title, body }) => (
                  <li key={title} className="flex gap-3">
                    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-loom text-ink-2">
                      <I size={20} aria-hidden />
                    </span>
                    <span>
                      <span className="block text-body-sm font-semibold text-ink">{t(title)}</span>
                      <span className="block text-body-sm text-ink-2">
                        {t(body, { amount: formatINR(COD_LIMIT_PAISE) })}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </aside>
          }
        >
          <SignIn
            next={next}
            google={google}
            initialTab={tab}
            initialMode={mode}
            verified={one(sp.verified) === "1"}
            needsName={Boolean(me && !me.name)}
            needsConsent={Boolean(me?.name && me.consentRequired)}
            turnstileSiteKey={turnstileSiteKey}
            googleNewAccount={!me && one(sp.error) === GOOGLE_NEW_ACCOUNT}
            initialError={
              sp.error && one(sp.error) !== GOOGLE_NEW_ACCOUNT
                ? t("web.account.googleUnfinished")
                : null
            }
          />
        </AuthShell>
      </PageTransition>
    );
  }

  const orders = (await safe((await userApi()).orders.list({}))).data ?? [];
  const recent = orders.slice(0, 3);

  const tiles: { href: string; icon: Icon; title: string; note: string }[] = [
    ...ACCOUNT_LINKS.map((l) => ({
      href: l.href,
      icon: ACCOUNT_ICONS[l.key],
      ...accountLinkText(t, l.key),
    })),
    {
      href: "/help",
      icon: Question,
      title: t("web.account.tile.help"),
      note: t("web.account.tile.helpNote"),
    },
    {
      href: "/legal/privacy",
      icon: ShieldCheck,
      title: t("web.account.tile.privacy"),
      note: t("web.account.tile.privacyNote"),
    },
    {
      href: "/sell",
      icon: Storefront,
      title: t("web.account.tile.sell"),
      note: t("web.account.tile.sellNote"),
    },
  ];

  return (
    <PageTransition>
      <div className="container-page max-w-5xl flex flex-col gap-3 pt-2.5 sm:pt-4">
        <header className="flex items-center gap-4 rounded-md bg-surface p-4 shadow-e1 ring-1 ring-line/70 sm:p-5">
          <Avatar name={me.name} size={56} />
          <div className="min-w-0 flex-1">
            <p className="text-caption text-ink-3">{t("account.yours")}</p>
            <h1 className="truncate text-h2 font-semibold text-ink sm:text-h1">
              {t("web.account.hello", { name: me.name.split(" ")[0] ?? me.name })}
            </h1>
            <p className="text-body-sm text-ink-2 tabular-nums">
              {me.phone ? formatPhone(me.phone) : me.email}
            </p>
          </div>
          <div className="hidden w-40 sm:block">
            <SignOutButton />
          </div>
        </header>

        <nav aria-label={t("nav.account")}>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3">
            {tiles.map(({ href, icon: I, title, note }) => (
              <li key={href} className="flex">
                <Link
                  href={href}
                  className="group flex w-full items-center gap-3.5 rounded-md bg-surface p-4 shadow-e1 ring-1 ring-line/70 transition-shadow hover:shadow-e2 hover:ring-line"
                >
                  <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-navy">
                    <I size={22} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-body font-semibold text-ink group-hover:underline">
                      {title}
                    </span>
                    <span className="block text-caption text-ink-3 sm:text-body-sm">{note}</span>
                  </span>
                  <CaretRight size={16} aria-hidden className="shrink-0 text-ink-3" />
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <section
          aria-labelledby="recent"
          className="rounded-md bg-surface shadow-e1 ring-1 ring-line/70"
        >
          <div className="flex items-center justify-between gap-4 px-4 pt-4 pb-2 sm:px-5">
            <h2 id="recent" className="flex items-center gap-2 text-h3 font-semibold text-ink">
              <ClockCounterClockwise size={20} aria-hidden /> {t("web.account.recentOrders")}
            </h2>
            {orders.length > 0 ? (
              <Link
                href="/orders"
                className="-mr-2 inline-flex h-10 items-center gap-0.5 rounded-sm px-2 text-body-sm font-medium text-navy hover:bg-navy-subtle"
              >
                {t("web.account.allOrders")} <CaretRight size={14} weight="bold" aria-hidden />
              </Link>
            ) : null}
          </div>
          {recent.length === 0 ? (
            <p className="px-4 pb-5 text-body-sm text-ink-2 sm:px-5">
              {t("web.account.noOrders")}{" "}
              <Link href="/" className="font-medium text-navy hover:underline">
                {t("cart.startShopping")}
              </Link>
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {recent.map((o) => (
                <li key={o.id}>
                  <Link
                    href={`/orders/${o.id}`}
                    className="group flex items-center gap-3 px-4 py-3 hover:bg-canvas sm:px-5"
                  >
                    <span className="relative size-12 shrink-0 overflow-hidden rounded-sm bg-sunken">
                      {o.images[0] ? (
                        <Image
                          src={o.images[0]}
                          alt=""
                          fill
                          sizes="48px"
                          className="object-cover"
                        />
                      ) : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-body-sm font-medium text-ink group-hover:underline">
                        {o.stores.join(", ")}
                      </span>
                      <span className="block text-caption text-ink-3 tabular-nums">
                        {t("web.account.orderLine", {
                          orderNo: o.orderNo,
                          date: dateFmt.format(new Date(o.placedAt)),
                          amount: formatINR(o.totalPaise),
                        })}
                      </span>
                      {/* Phones: the status sits under the line so the shop and order number keep the width. */}
                      <Badge tone={statusTone(o.status)} className="mt-1 flex w-fit sm:hidden">
                        <StatusText status={o.status} label={o.statusLabel} />
                      </Badge>
                    </span>
                    <Badge tone={statusTone(o.status)} className="hidden shrink-0 sm:inline-flex">
                      <StatusText status={o.status} label={o.statusLabel} />
                    </Badge>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="sm:hidden">
          <SignOutButton />
        </div>
      </div>
    </PageTransition>
  );
}

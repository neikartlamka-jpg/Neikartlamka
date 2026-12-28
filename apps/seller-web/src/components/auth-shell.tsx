import type { ReactNode } from "react";
import Link from "next/link";
import { Bank, MapPinArea, Moped } from "@phosphor-icons/react/ssr";
import { SelvedgeStripe } from "@toumun/ui-web";
import { Wordmark } from "@/components/wordmark";
import { ts } from "@toumun/i18n/seller";

const SHOP_SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

const WHY = [
  {
    icon: MapPinArea,
    title: ts("seller.auth.shell.why1Title"),
    body: ts("seller.auth.shell.why1Body"),
  },
  {
    icon: Moped,
    title: ts("seller.auth.shell.why2Title"),
    body: ts("seller.auth.shell.why2Body"),
  },
  {
    icon: Bank,
    title: ts("seller.auth.shell.why3Title"),
    body: ts("seller.auth.shell.why3Body"),
  },
] as const;

/**
 * Frame for every sign-in, sign-up and password page: one card, left-aligned, at most 400 px wide.
 * On wide screens a calm "Why sell on NEIKart" panel sits beside it; on phones the same three
 * points shrink to a short list under the card, so nothing is ever cut off.
 */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SelvedgeStripe />
      <header className="container-page flex h-16 items-center justify-between gap-4">
        <Link href="/signin" className="rounded-xs" aria-label={ts("seller.auth.shell.homeLabel")}>
          <Wordmark />
        </Link>
        <a
          href={SHOP_SITE}
          className="hidden h-11 items-center rounded-sm px-2 text-body-sm text-ink-2 hover:text-ink sm:inline-flex"
        >
          {ts("seller.auth.shell.goShopping")}
        </a>
      </header>

      <main
        id="main"
        className="container-page grid flex-1 content-start gap-10 py-6 sm:py-10 lg:grid-cols-2 lg:gap-16 lg:pt-20 lg:pb-16"
      >
        <div className="mx-auto w-full max-w-[25rem] lg:mr-0 lg:ml-auto">
          <div className="rounded-md border border-line bg-surface p-6 shadow-e1 sm:p-8">
            {children}
          </div>
        </div>

        {/* Desktop: the reasons beside the card. */}
        <aside
          aria-labelledby="why-sell"
          className="hidden max-w-[26rem] self-start overflow-hidden rounded-md border border-line bg-surface lg:block"
        >
          <SelvedgeStripe height={4} />
          <div className="p-8">
            <h2 id="why-sell" className="text-h2 font-semibold text-ink">
              {ts("seller.auth.shell.whyTitle")}
            </h2>
            <p className="mt-1 text-body-sm text-ink-2">
              {ts("seller.auth.shell.whySubtitle")}
            </p>
            <ul className="mt-6 flex flex-col gap-5">
              {WHY.map(({ icon: Icon, title, body }) => (
                <li key={title} className="flex gap-4">
                  <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-loom text-navy">
                    <Icon size={20} weight="duotone" aria-hidden />
                  </span>
                  <span>
                    <span className="block text-body-sm font-semibold text-ink">{title}</span>
                    <span className="mt-0.5 block text-body-sm text-ink-2">{body}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </aside>

        {/* Phones and tablets: the same points, compact, under the card. */}
        <section
          aria-label={ts("seller.auth.shell.whyTitle")}
          className="mx-auto w-full max-w-[25rem] lg:hidden"
        >
          <ul className="flex flex-col gap-3">
            {WHY.map(({ icon: Icon, title }) => (
              <li key={title} className="flex items-center gap-3 text-body-sm text-ink-2">
                <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-loom text-navy">
                  <Icon size={16} weight="duotone" aria-hidden />
                </span>
                {title}
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className="container-page py-6 text-caption text-ink-3 sm:hidden">
        <a
          href={SHOP_SITE}
          className="inline-flex h-11 items-center font-medium text-ink-2 underline underline-offset-2 hover:text-ink"
        >
          {ts("seller.auth.shell.goShopping")}
        </a>
      </footer>
    </div>
  );
}

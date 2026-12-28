import type { Metadata } from "next";
import Link from "next/link";
import { CaretRight } from "@phosphor-icons/react/ssr";
import { PageHeader } from "@/components/hub";
import { SignOutButton } from "@/components/sign-out";
import { menuFor, type CountKey } from "@/lib/menu";
import { getDisputesWaiting, getShopHome } from "@/lib/session";
import { ts } from "@toumun/i18n/seller";

export const metadata: Metadata = { title: ts("seller.nav.more") };

export default async function MorePage() {
  const [home, disputes] = await Promise.all([getShopHome(), getDisputesWaiting()]);
  const counts: Record<CountKey, number> = {
    orders: home.counts.new,
    stock: home.lowStock,
    products: home.attention.notApproved,
    reviews: home.attention.unansweredReviews,
    disputes,
  };
  return (
    <div className="max-w-xl mx-auto">
      <PageHeader title={ts("seller.nav.more")} description={home.store.name} />
      {menuFor(home.me.permissions).map((g) => (
        <section key={g.title} aria-labelledby={`g-${g.title}`} className="mt-5 first-of-type:mt-0">
          <h2 id={`g-${g.title}`} className="px-1 text-caption font-medium text-ink-3">
            {g.title}
          </h2>
          <ul className="mt-1.5 divide-y divide-line rounded-sm border border-line bg-surface">
            {g.items.map(({ href, label, hint, count }) => (
              <li key={href}>
                <Link
                  href={href}
                  className="flex min-h-14 items-center gap-3 px-4 py-2 text-body text-ink hover:bg-canvas"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-body-sm font-medium">{label}</span>
                    <span className="block truncate text-caption text-ink-3">{hint}</span>
                  </span>
                  {count && counts[count] > 0 ? (
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-sunken px-1.5 text-caption font-semibold text-ink-2 tabular-nums">
                      {counts[count]}
                    </span>
                  ) : null}
                  <CaretRight size={16} aria-hidden className="text-ink-3" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <div className="mt-6 rounded-sm border border-line bg-surface p-1">
        <SignOutButton className="flex h-11 w-full items-center gap-2 rounded-xs px-3 text-body-sm text-ink-2 hover:bg-canvas hover:text-ink disabled:opacity-50" />
      </div>
    </div>
  );
}

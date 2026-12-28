import Link from "@/components/link";
import {
  MagnifyingGlass,
  House,
  Package,
  SquaresFour,
  Storefront,
} from "@phosphor-icons/react/ssr";
import { getT } from "@/lib/prefs";

const LINKS = [
  { href: "/", icon: House, label: "nav.home" },
  { href: "/categories", icon: SquaresFour, label: "footer.allCategories" },
  { href: "/shops", icon: Storefront, label: "footer.shopsNearYou" },
  { href: "/orders", icon: Package, label: "account.orders" },
] as const;

export default async function NotFound() {
  const t = await getT();
  return (
    <div className="container-page pt-4 sm:pt-8">
      <section
        aria-labelledby="nf-title"
        className="max-w-2xl mx-auto rounded-md bg-surface px-5 py-10 text-center shadow-e1 ring-1 ring-line/70 sm:px-10 sm:py-14"
      >
        <p className="text-body-sm font-semibold text-navy tabular-nums">{t("web.notFound.code")}</p>
        <h1
          id="nf-title"
          className="mt-2 text-h1 font-semibold text-balance text-ink sm:text-display"
        >
          {t("web.notFound.title")}
        </h1>
        <p className="max-w-md mx-auto mt-2 text-body text-ink-2">
          {t("web.notFound.body")}
        </p>
        <form action="/search" role="search" className="max-w-md mx-auto mt-6 flex gap-2">
          <label htmlFor="nf-q" className="sr-only">
            {t("web.notFound.searchLabel")}
          </label>
          <input
            id="nf-q"
            name="q"
            type="search"
            enterKeyHint="search"
            placeholder={t("search.placeholder")}
            className="h-11 min-w-0 flex-1 rounded-sm border border-control bg-surface px-4 text-body text-ink placeholder:text-ink-3 hover:border-ink"
          />
          <button
            type="submit"
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-sm bg-navy px-4 text-body-sm font-semibold text-white hover:bg-navy-pressed"
          >
            <MagnifyingGlass size={18} weight="bold" aria-hidden /> {t("nav.search")}
          </button>
        </form>
        <ul className="max-w-md mx-auto mt-6 grid grid-cols-2 gap-2">
          {LINKS.map(({ href, icon: Icon, label }) => (
            <li key={href}>
              <Link
                href={href}
                className="flex h-12 items-center gap-2 rounded-sm border border-line px-3 text-body-sm font-medium text-ink hover:border-ink hover:bg-canvas"
              >
                <Icon size={18} aria-hidden className="text-navy" /> {t(label)}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

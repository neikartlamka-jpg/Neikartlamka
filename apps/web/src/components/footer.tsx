import Link from "@/components/link";
import { ArrowRight } from "@phosphor-icons/react/ssr";
import { SelvedgeStripe } from "@toumun/ui-web";
import { ConsumerHelplineLine } from "./consumer-helpline";
import { ContactDetails } from "./contact-details";
import { Logo } from "./wordmark";
import { getT } from "@/lib/prefs";

const groups = [
  {
    id: "shop",
    title: "footer.shop",
    links: [
      ["footer.allCategories", "/categories"],
      ["footer.shopsNearYou", "/shops"],
      ["footer.madeInLamka", "/c/local"],
      ["footer.newThisWeek", "/search?sort=newest"],
      ["footer.secondHand", "/c/second-hand"],
    ],
  },
  {
    id: "help",
    title: "footer.help",
    links: [
      ["footer.helpCentre", "/help"],
      ["footer.whereIsMyOrder", "/orders"],
      ["footer.returnsRefunds", "/legal/returns"],
      ["footer.delivery", "/legal/shipping"],
      ["footer.cancelling", "/legal/cancellation"],
      ["footer.reportProblem", "/help#report"],
      ["footer.grievance", "/legal/grievance"],
    ],
  },
  {
    id: "neikart",
    title: "footer.company",
    links: [
      ["footer.ranking", "/legal/ranking"],
      ["footer.darkPatterns", "/legal/dark-patterns"],
      ["footer.terms", "/legal/terms"],
      ["footer.privacy", "/legal/privacy"],
      ["footer.credits", "/legal/credits"],
    ],
  },
] as const;

/**
 * Cotton-coloured footer under a woven selvedge edge. Three short columns, said plainly,
 * and an open door for shopkeepers. No "back to top" bar, no wall of trust badges.
 */
export async function Footer() {
  const t = await getT();
  return (
    <footer className="mt-8 sm:mt-12">
      <SelvedgeStripe />
      <div className="bg-sunken text-ink">
        <div className="container-page grid gap-10 py-10 lg:grid-cols-[minmax(0,22rem)_1fr] lg:gap-16 lg:py-14">
          <div>
            <Link href="/" aria-label={t("nav.homeLink")} className="inline-flex rounded-sm">
              <Logo className="h-12" priority={false} sizes="132px" />
            </Link>
            <p className="max-w-xs mt-3 text-body text-pretty text-ink-2">{t("footer.about")}</p>
            <h2 className="mt-5 text-body-sm font-semibold text-ink">{t("footer.contact")}</h2>
            <ContactDetails className="mt-1" />
            <Link
              href="/sell"
              className="group mt-4 inline-flex min-h-11 items-center gap-2 rounded-sm border border-line bg-surface px-4 text-body-sm font-medium text-ink transition-colors hover:border-ink"
            >
              {t("footer.sell")}
              <ArrowRight
                size={16}
                aria-hidden
                className="transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
              />
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3">
            {groups.map((g) => (
              <nav key={g.id} aria-labelledby={`f-${g.id}`}>
                <h2 id={`f-${g.id}`} className="text-body-sm font-semibold text-ink">
                  {t(g.title)}
                </h2>
                <ul className="mt-2 flex flex-col">
                  {g.links.map(([label, href]) => (
                    <li key={label}>
                      <Link
                        href={href}
                        className="-mx-1 inline-flex min-h-10 items-center rounded-xs px-1 text-body-sm text-ink-2 transition-colors hover:text-ink hover:underline"
                      >
                        {t(label)}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
        </div>

        <div className="border-t border-line">
          <div className="container-page flex flex-col gap-1.5 pt-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-caption text-ink-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-x-6">
            <p>
              © {new Date().getFullYear()} NEIKart · {t("footer.place")}
            </p>
            <p>{t("footer.payments")}</p>
            <ConsumerHelplineLine />
          </div>
        </div>
      </div>
    </footer>
  );
}

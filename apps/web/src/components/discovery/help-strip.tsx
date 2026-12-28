import Link from "@/components/link";
import {
  ArrowCounterClockwise,
  CaretRight,
  Headset,
  Package,
  Truck,
} from "@phosphor-icons/react/ssr";
import type { MessageKey } from "@toumun/i18n";
import { getT } from "@/lib/prefs";

const LINKS: { href: string; icon: typeof Package; title: MessageKey; note: MessageKey }[] = [
  {
    href: "/orders",
    icon: Package,
    title: "web.home.help.track",
    note: "web.home.help.trackNote",
  },
  {
    href: "/legal/returns",
    icon: ArrowCounterClockwise,
    title: "footer.returnsRefunds",
    note: "web.home.help.returnsNote",
  },
  {
    href: "/legal/shipping",
    icon: Truck,
    title: "footer.delivery",
    note: "web.home.help.deliveryNote",
  },
  {
    href: "/legal/grievance",
    icon: Headset,
    title: "web.home.help.talk",
    note: "web.home.help.talkNote",
  },
];

/** The home page "Help" entry: a compact strip of the questions people ask most. */
export async function HelpStrip() {
  const t = await getT();
  return (
    <section
      aria-labelledby="help-h"
      className="rounded-md bg-surface shadow-e1 ring-1 ring-line/70"
    >
      <div className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:gap-6 sm:p-5">
        <div className="shrink-0 sm:w-52">
          <h2 id="help-h" className="text-h3 font-semibold text-ink sm:text-h2">
            {t("web.home.help.title")}
          </h2>
          <p className="mt-0.5 text-caption text-ink-3 sm:text-body-sm">
            {t("web.home.help.body")}
          </p>
        </div>
        <ul className="grid flex-1 grid-cols-2 gap-2 lg:grid-cols-4">
          {LINKS.map(({ href, icon: Icon, title, note }) => (
            <li key={href}>
              <Link
                href={href}
                className="group flex h-full items-center gap-2.5 rounded-sm px-2.5 py-2.5 ring-1 ring-line transition-colors hover:bg-navy-subtle hover:ring-navy/30"
              >
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-navy-subtle text-navy">
                  <Icon size={18} aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-caption font-semibold text-ink sm:text-body-sm">
                    {t(title)}
                  </span>
                  <span className="block text-caption text-pretty text-ink-3">{t(note)}</span>
                </span>
                <CaretRight
                  size={14}
                  aria-hidden
                  className="hidden shrink-0 text-ink-3 group-hover:text-navy sm:block"
                />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

import type { Metadata } from "next";
import Link from "@/components/link";
import { CaretRight } from "@phosphor-icons/react/ssr";
import { AddressBook } from "@/components/account/address-book";
import { api } from "@/lib/api";
import { requireMe, userApi } from "@/lib/session";
import { getT } from "@/lib/prefs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("web.account.addresses.metaTitle"), robots: { index: false } };
}

export default async function AddressesPage() {
  const me = await requireMe("/account/addresses");
  const t = await getT();
  const [addresses, localities] = await Promise.all([
    (await userApi()).account.addresses({}),
    api.location.localities({}),
  ]);
  return (
    <div className="container-page max-w-5xl flex flex-col gap-3 pt-2.5 sm:pt-3">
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
              {t("account.addresses")}
            </span>
          </li>
        </ol>
      </nav>
      <header className="rounded-md bg-surface px-4 py-4 shadow-e1 ring-1 ring-line/70 sm:px-5">
        <h1 className="text-h2 font-semibold text-ink sm:text-h1">{t("account.addresses")}</h1>
        <p className="mt-1 text-body-sm text-ink-2">{t("web.account.addresses.intro")}</p>
      </header>
      <AddressBook
        initial={addresses}
        localities={localities}
        me={{ name: me.name, phone: me.phone }}
      />
    </div>
  );
}

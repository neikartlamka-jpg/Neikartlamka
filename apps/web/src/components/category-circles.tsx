import Image from "@/components/img";
import Link from "@/components/link";
import { SquaresFour } from "@phosphor-icons/react/ssr";
import type { CategoryNode } from "@toumun/contracts";
import { getT } from "@/lib/prefs";

/** Department shortcuts: one compact row, scrolls sideways on phones. */
export async function CategoryCircles({ items }: { items: CategoryNode[] }) {
  const t = await getT();
  const cell = "group flex flex-col items-center gap-1.5 rounded-sm py-1 text-center";
  const ring =
    "relative block size-16 overflow-hidden rounded-full bg-canvas ring-1 ring-line transition-shadow duration-200 group-hover:ring-2 group-hover:ring-navy sm:size-18";
  return (
    <ul className="-mx-3 flex scrollbar-none gap-1 overflow-x-auto px-3 sm:-mx-5 sm:px-5 lg:mx-0 lg:grid lg:grid-cols-9 lg:gap-2 lg:overflow-visible lg:px-0">
      {items.map((c) => (
        <li key={c.id} className="w-20 shrink-0 lg:w-auto">
          <Link href={c.href} className={cell}>
            <span className={ring}>
              {c.image ? (
                <Image src={c.image.key} alt="" fill sizes="72px" className="object-cover" />
              ) : null}
            </span>
            <span className="leading-tight sm:leading-tight line-clamp-2 text-caption font-medium text-ink sm:text-body-sm">
              {c.name}
            </span>
          </Link>
        </li>
      ))}
      <li className="w-20 shrink-0 lg:w-auto">
        <Link href="/categories" className={cell}>
          <span className={`${ring} flex items-center justify-center bg-navy-subtle text-navy`}>
            <SquaresFour size={26} aria-hidden />
          </span>
          <span className="leading-tight sm:leading-tight text-caption font-medium text-ink sm:text-body-sm">
            {t("footer.allCategories")}
          </span>
        </Link>
      </li>
    </ul>
  );
}

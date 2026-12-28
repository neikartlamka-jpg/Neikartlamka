import Image from "@/components/img";
import Link from "@/components/link";
import type { CategoryNode } from "@toumun/contracts";

export function CategoryTiles({ items }: { items: CategoryNode[] }) {
  return (
    <ul className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 scrollbar-none md:mx-0 md:grid md:grid-cols-7 md:overflow-visible md:px-0">
      {items.map((c) => (
        <li key={c.id} className="w-24 shrink-0 md:w-auto">
          <Link href={c.href} className="group flex flex-col gap-2 rounded-md">
            <span className="relative block aspect-square overflow-hidden rounded-md border border-line bg-sunken transition-colors duration-150 group-hover:border-ink">
              {c.image ? (
                <Image src={c.image.key} alt="" fill sizes="(min-width: 48rem) 160px, 96px" className="object-cover" />
              ) : null}
            </span>
            <span className="text-body-sm leading-snug font-medium text-ink group-hover:underline">{c.name}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

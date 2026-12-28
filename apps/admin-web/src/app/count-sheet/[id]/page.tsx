import { ta } from "@toumun/i18n/admin";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CaretLeft } from "@phosphor-icons/react/ssr";
import { PrintSheetButton } from "@/components/inventory/print-button";
import { date } from "@/lib/format";
import { uuidOr } from "@/lib/inventory";
import { userApi } from "@/lib/session";
import { requirePermission } from "@/lib/staff";

export const metadata: Metadata = { title: ta("admin.inventory.counts.print") };

/**
 * Printable count sheet with a blank "Counted" column. Outside the (admin) shell so it prints on a clean page;
 * still behind sign-in and the inventory permission.
 */
export default async function CountSheetPrintPage({ params }: PageProps<"/count-sheet/[id]">) {
  const id = uuidOr((await params).id);
  if (!id) notFound();
  await requirePermission("inventory.manage");
  const c = await (await userApi()).admin.inventory.count({ id }).catch(() => null);
  if (!c) notFound();

  return (
    <main
      id="main"
      className="max-w-4xl mx-auto w-full bg-canvas p-4 text-ink sm:p-8 print:max-w-none print:bg-white print:p-0"
    >
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link
          href={`/inventory/counts/${c.id}`}
          className="inline-flex min-h-11 items-center gap-1 text-body-sm font-medium text-navy hover:underline"
        >
          <CaretLeft size={14} aria-hidden />
          {ta("admin.inventory.counts.sheetBack")}
        </Link>
        <PrintSheetButton />
      </div>

      <article className="rounded-md border border-line bg-surface p-5 sm:p-6 print:border-0 print:p-0">
        <header className="border-b border-line pb-4">
          <h1 className="text-h2 font-semibold break-words tabular-nums">
            {ta("admin.inventory.counts.sheetTitle", { no: c.countNo })}
          </h1>
          <p className="text-body-sm text-ink-2">
            {ta("admin.inventory.counts.sheetMeta", {
              place: c.locationName,
              date: date(c.createdAt),
              name: c.startedBy ?? ta("admin.inventory.common.system"),
            })}
          </p>
          <p className="mt-1 text-caption text-ink-3 print:hidden">
            {ta("admin.inventory.counts.sheetHint")}
          </p>
        </header>

        <div
          role="region"
          aria-label={ta("admin.inventory.counts.sheet")}
          // A scroll box must be focusable for keyboard scrolling (axe scrollable-region-focusable).
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className="mt-4 overflow-x-auto print:overflow-visible"
        >
          <table className="w-full min-w-[30rem] text-left text-body-sm">
            <caption className="sr-only">{ta("admin.inventory.counts.sheet")}</caption>
            <thead className="text-caption text-ink-3">
              <tr className="border-b border-line">
                <th scope="col" className="w-8 py-2 pr-2 font-medium">
                  #
                </th>
                <th scope="col" className="py-2 font-medium">
                  {ta("admin.inventory.common.item")}
                </th>
                <th scope="col" className="w-24 py-2 pl-3 text-right font-medium">
                  {ta("admin.inventory.counts.expected")}
                </th>
                <th scope="col" className="w-28 py-2 pl-3 text-right font-medium">
                  {ta("admin.inventory.counts.counted")}
                </th>
              </tr>
            </thead>
            <tbody>
              {c.lines.map((l, n) => (
                <tr key={l.variantId} className="break-inside-avoid border-b border-line align-top">
                  <td className="py-2.5 pr-2 text-ink-3 tabular-nums">{n + 1}</td>
                  <td className="min-w-0 py-2.5 pr-3">
                    <span className="block font-medium break-words">{l.title}</span>
                    <span className="block text-caption break-all text-ink-3">
                      {l.variantLabel} · {ta("admin.inventory.common.sku", { sku: l.sku })}
                    </span>
                  </td>
                  <td className="py-2.5 pl-3 text-right tabular-nums">{l.currentQty}</td>
                  <td className="py-2.5 pl-3">
                    <span
                      role="img"
                      aria-label={ta("admin.inventory.counts.countedFor", { name: l.title })}
                      className="ml-auto block h-8 w-24 rounded-xs border-2 border-ink/60"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <footer className="mt-8 grid gap-8 sm:grid-cols-2 print:grid-cols-2">
          {[
            ta("admin.inventory.counts.sheetCountedBy"),
            ta("admin.inventory.counts.sheetCheckedBy"),
          ].map((label) => (
            <p key={label} className="border-t border-ink/60 pt-2 text-caption text-ink-2">
              {label}
            </p>
          ))}
        </footer>
      </article>
    </main>
  );
}

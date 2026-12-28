import { ta } from "@toumun/i18n/admin";
import Link from "next/link";
import type { InventoryMovement } from "@toumun/contracts";
import { cn } from "@toumun/ui-web";
import { dateShort, money, time } from "@/lib/format";
import { reasonLabel, signed } from "@/lib/inventory";

/**
 * Table cells for a stock movement (History and Adjustments). The change shows a + or − sign and the words
 * "added"/"taken away" for screen readers, so it never relies on colour alone.
 */
export function movementCells(m: InventoryMovement) {
  return {
    when: (
      <span className="num whitespace-nowrap">
        {dateShort(m.at)} <span className="text-ink-3">{time(m.at)}</span>
      </span>
    ),
    product: (
      <span className="block min-w-0">
        <span className="line-clamp-1 font-medium text-ink">{m.title}</span>
        <span className="block truncate text-caption text-ink-3">
          {m.variantLabel} · {m.sku}
        </span>
      </span>
    ),
    what: reasonLabel(m.reason),
    change: (
      <span
        className={cn(
          "num font-semibold",
          m.delta > 0 ? "text-success" : m.delta < 0 ? "text-danger" : "text-ink-3",
        )}
      >
        <span aria-hidden>{signed(m.delta)}</span>
        <span className="sr-only">
          {m.delta >= 0
            ? ta("admin.inventory.move.up", { count: m.delta })
            : ta("admin.inventory.move.down", { count: Math.abs(m.delta) })}
        </span>
      </span>
    ),
    place: m.locationName ?? <span className="text-ink-3">—</span>,
    supplier: m.supplierName ?? <span className="text-ink-3">—</span>,
    unitCost:
      m.unitCostPaise === null ? (
        <span className="text-ink-3">—</span>
      ) : (
        <span className="num">{money(m.unitCostPaise)}</span>
      ),
    ref: m.ref ? (
      m.ref.href ? (
        <Link
          href={m.ref.href}
          className="num font-medium whitespace-nowrap text-navy hover:underline"
        >
          {m.ref.label}
        </Link>
      ) : (
        <span className="num">{m.ref.label}</span>
      )
    ) : (
      <span className="text-ink-3">—</span>
    ),
    why: m.note ? (
      <span className="line-clamp-2 max-w-64 text-ink-2">{m.note}</span>
    ) : (
      <span className="text-ink-3">—</span>
    ),
    by: m.actorName ?? <span className="text-ink-3">{ta("admin.inventory.common.system")}</span>,
  };
}

import { formatDate, formatTime } from "./date";
import { formatINR } from "./money";
import { formatPhone } from "./phone";

/** The parts of a packing slip (packages/contracts PackingSlip) the shared text needs. */
export interface SlipForText {
  orderNo: string;
  subOrderNo: string;
  placedAt: string;
  paymentMethod: "online" | "cod";
  codAmountPaise: number;
  totalPaise: number;
  promisedBy: string | null;
  shop: { name: string; phone: string | null };
  deliverTo: { name: string; phone: string; address: string; landmark: string | null };
  items: {
    title: string;
    variantLabel: string | null;
    sku: string;
    qty: number;
    lineTotalPaise: number;
    /** Already a label, e.g. "Like new"; null for a new item. */
    conditionLabel: string | null;
  }[];
}

/** Cash-on-delivery fee: what the rider collects above the order total. */
export const slipCodFee = (
  p: Pick<SlipForText, "paymentMethod" | "codAmountPaise" | "totalPaise">,
): number => (p.paymentMethod === "cod" ? Math.max(0, p.codAmountPaise - p.totalPaise) : 0);

/**
 * A packing slip as plain text, to send on WhatsApp (which shows *bold*) or any other app.
 * Same content on the seller website and the seller app.
 */
export function packingSlipText(p: SlipForText): string {
  const lines: (string | null)[] = [
    `*Packing slip ${p.subOrderNo}*`,
    `Order ${p.orderNo} · ${formatDate(p.placedAt)}`,
    p.promisedBy ? `1-hour delivery · deliver by ${formatTime(p.promisedBy)}` : null,
    "",
    "*Deliver to*",
    p.deliverTo.name,
    p.deliverTo.address,
    p.deliverTo.landmark
      ? /^near\b/i.test(p.deliverTo.landmark)
        ? p.deliverTo.landmark
        : `Near ${p.deliverTo.landmark}`
      : null,
    formatPhone(p.deliverTo.phone),
    "",
    "*Items*",
    ...p.items.map(
      (i) =>
        `${i.qty} × ${i.title}${i.variantLabel ? ` (${i.variantLabel})` : ""}${i.conditionLabel ? ` · Second hand, ${i.conditionLabel}` : ""} · ${i.sku} · ${formatINR(i.lineTotalPaise)}`,
    ),
    "",
    `Total ${formatINR(p.totalPaise + slipCodFee(p))}`,
    p.paymentMethod === "cod"
      ? `*Collect ${formatINR(p.codAmountPaise)} in cash*`
      : "Paid online. Nothing to collect.",
    "",
    `From ${p.shop.name}${p.shop.phone ? ` · ${formatPhone(p.shop.phone)}` : ""}`,
  ];
  return lines.filter((l): l is string => l !== null).join("\n");
}

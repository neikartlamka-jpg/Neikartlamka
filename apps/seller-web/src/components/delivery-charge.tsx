import type { ShopSettings } from "@toumun/contracts";
import { ts } from "@toumun/i18n/seller";
import { money } from "@/lib/format";

type Charge = Pick<
  ShopSettings,
  "deliveryFeePaise" | "freeDeliveryAbovePaise" | "deliveryFeeVariesByZone"
>;

/** "₹30 per order, free above ₹1,499", or "Free delivery". */
export function deliveryChargeText(c: Charge): string {
  if (c.deliveryFeePaise === 0) return ts("seller.delivery.free");
  if (c.freeDeliveryAbovePaise != null)
    return ts("seller.delivery.perOrderFreeAbove", {
      amount: money(c.deliveryFeePaise),
      threshold: money(c.freeDeliveryAbovePaise),
    });
  return ts("seller.delivery.perOrder", { amount: money(c.deliveryFeePaise) });
}

/** Who sets the charge, and whether customers in some areas pay a different one. */
export function deliveryChargeHint(c: Charge): string {
  return c.deliveryFeeVariesByZone
    ? ts("seller.delivery.hintZones")
    : ts("seller.delivery.hintFixed");
}

/**
 * The shop's delivery charge, read-only (phase1plan.md 9.7: "Sellers see the charge in My store but cannot change
 * it"). The API works it out from the admin's rules, the same way checkout does.
 */
export function DeliveryCharge({ charge }: { charge: Charge }) {
  return (
    <section
      aria-labelledby="delivery-charge-title"
      className="mt-6 rounded-sm border border-line bg-surface p-5 md:p-6"
    >
      <h2 id="delivery-charge-title" className="text-body-sm font-medium text-ink">
        {ts("seller.delivery.chargeTitle")}
      </h2>
      <p className="mt-2 flex min-h-11 items-center rounded-sm bg-sunken px-3 text-body text-ink tabular-nums">
        {deliveryChargeText(charge)}
      </p>
      <p className="mt-1.5 text-body-sm text-ink-3">
        {deliveryChargeHint(charge)} {ts("seller.delivery.customersSee")}
      </p>
    </section>
  );
}

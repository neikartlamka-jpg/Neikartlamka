import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PayoutsOverview, ProductDetail, Quote, SellerInvoice } from "@toumun/contracts";
import { bestPromotion, isPromotionLive, priceCart, promotionUnitDiscount, type Promotion } from "@toumun/domain";
import { expectBooksAndStockConsistent, journals, newCustomer, ok, place, q, shop, type Shop } from "./helpers";

const at = new Date("2026-12-21T10:00:00Z");
const promo = (over: Partial<Promotion> = {}): Promotion => ({
  id: "p1",
  title: "Winter offer",
  kind: "percent",
  value: 2000,
  startsAt: new Date("2026-12-01T00:00:00Z"),
  endsAt: new Date("2026-12-31T00:00:00Z"),
  status: "approved",
  ...over,
});

describe("seller promotions: maths", () => {
  it("takes percent offers in basis points, rounding down, and flat offers per unit", () => {
    expect(promotionUnitDiscount(49_900, { kind: "percent", value: 1000 })).toBe(4_990);
    expect(promotionUnitDiscount(999, { kind: "percent", value: 1500 })).toBe(149); // 149.85 → 149
    expect(promotionUnitDiscount(50_000, { kind: "flat", value: 7_500 })).toBe(7_500);
  });

  it("never takes an item below ₹1", () => {
    expect(promotionUnitDiscount(5_000, { kind: "flat", value: 500_000 })).toBe(4_900);
    expect(promotionUnitDiscount(100, { kind: "percent", value: 9000 })).toBe(0);
  });

  it("applies only approved offers inside their dates", () => {
    expect(isPromotionLive(promo(), at)).toBe(true);
    expect(isPromotionLive(promo({ status: "pending_review" }), at)).toBe(false);
    expect(isPromotionLive(promo({ status: "rejected" }), at)).toBe(false);
    expect(isPromotionLive(promo({ status: "ended" }), at)).toBe(false);
    expect(isPromotionLive(promo({ endsAt: at }), at)).toBe(false); // ends exactly now
    expect(isPromotionLive(promo({ startsAt: new Date("2026-12-22T00:00:00Z") }), at)).toBe(false);
  });

  it("picks the live offer that saves the customer most", () => {
    const best = bestPromotion(
      10_000,
      [promo({ id: "a", value: 1000 }), promo({ id: "b", kind: "flat", value: 1_500 }), promo({ id: "c", value: 5000, status: "pending_review" })],
      at,
    );
    expect(best?.promotion.id).toBe("b");
    expect(best?.unitDiscount).toBe(1_500);
    expect(bestPromotion(10_000, [promo({ status: "rejected" })], at)).toBeNull();
  });

  it("applies the offer first and the coupon to what is left", () => {
    const r = priceCart({
      lines: [{ variantId: "v", storeId: "s", categoryPath: "local", qty: 2, unitPrice: 10_000, unitMrp: 12_000, gstRateBps: 500, promoUnitDiscount: 2_000 }],
      stores: [{ storeId: "s", deliveryFee: 2_000, minOrder: 0 }],
      coupon: { code: "TEN", type: "percent", value: 1000, minOrderPaise: 0, fundedBy: "platform", firstOrderOnly: false, validFrom: new Date(0), isActive: true },
      isFirstOrder: false,
      paymentMethod: "online",
      codFee: 0,
      at,
    });
    const line = r.stores[0]!.lines[0]!;
    expect(line.offerUnitPrice).toBe(8_000);
    expect(line.promoDiscount).toBe(4_000);
    expect(r.subtotal).toBe(16_000);
    expect(r.promoDiscount).toBe(4_000);
    expect(r.couponDiscount).toBe(1_600); // 10% of ₹160, not of ₹200
    expect(r.total).toBe(16_000 - 1_600 + 2_000);
    expect(r.savings).toBe(24_000 - 16_000 + 1_600);
  });
});

describe("seller promotions at checkout", () => {
  let a: Shop;
  let v: Shop["variants"][number];
  let slug: string;
  let promoId: string;
  const couponCode = `PROMO${Date.now() % 100_000}`;

  beforeAll(async () => {
    a = await shop(108);
    v = a.variants.find((x) => x.pricePaise >= 10_000 && x.available >= 5) ?? a.variants[0]!;
    [{ slug } = { slug: "" }] = await q<{ slug: string }>(`select slug from products where id = $1`, [v.productId]);
    await q(
      `insert into coupons (code, title, type, value, min_order_paise, funded_by, limit_per_user) values ($1, 'Test ₹20 off', 'flat', 2000, 0, 'platform', 5)`,
      [couponCode],
    );
  });

  afterAll(async () => {
    // Leave prices as they were for the test files that run after this one.
    await q(`delete from promotions where store_id = $1`, [a.storeId]);
    // The test coupon stops working too, so it never shows among the home page's offers in later files.
    await q(`update coupons set is_active = false where code = $1`, [couponCode]);
    await expectBooksAndStockConsistent();
  });

  const quote = (token: string, extra: Record<string, unknown> = {}) =>
    ok<Quote>("checkout.quote", { lines: [{ variantId: v.id, qty: 2 }], paymentMethod: "online", ...extra }, token);

  it("ignores an offer until the admin approves it", async () => {
    const c = await newCustomer();
    const starts = new Date(Date.now() - 60_000).toISOString();
    const ends = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const created = await ok<{ id: string; status: string }>(
      "promotions.create",
      { title: "Christmas week", kind: "percent", value: 2000, productIds: [v.productId], startsAt: starts, endsAt: ends },
      a.token,
    );
    promoId = created.id;
    expect(created.status).toBe("pending_review");
    const before = await quote(c.token, { addressId: c.addressId });
    expect(before.offerDiscountPaise).toBe(0);
    expect(before.stores[0]!.lines[0]!.offer).toBeNull();
    expect(before.stores[0]!.lines[0]!.unitPricePaise).toBe(v.pricePaise);

    await q(`update promotions set status = 'rejected' where id = $1`, [promoId]);
    expect((await quote(c.token, { addressId: c.addressId })).offerDiscountPaise).toBe(0);
  });

  it("shows the offer price on the quote, product page and product cards once approved", async () => {
    await q(`update promotions set status = 'approved' where id = $1`, [promoId]);
    const c = await newCustomer();
    const off = Math.floor((v.pricePaise * 2000) / 10_000);
    const r = await quote(c.token, { addressId: c.addressId });
    const line = r.stores[0]!.lines[0]!;
    expect(line.unitPricePaise).toBe(v.pricePaise - off);
    expect(line.offer).toMatchObject({ title: "Christmas week", unitPriceBeforePaise: v.pricePaise });
    expect(line.lineTotalPaise).toBe((v.pricePaise - off) * 2);
    expect(r.offerDiscountPaise).toBe(off * 2);
    expect(r.subtotalPaise).toBe((v.pricePaise - off) * 2);

    const p = await ok<ProductDetail>("catalog.product", { slug });
    const pv = p.variants.find((x) => x.id === v.id)!;
    expect(pv.pricePaise).toBe(v.pricePaise - off);
    expect(pv.offer?.unitPriceBeforePaise).toBe(v.pricePaise);

    const [{ slug: storeSlug } = { slug: "" }] = await q<{ slug: string }>(`select slug from stores where id = $1`, [a.storeId]);
    const store = await ok<{ sections: { items: { id: string; pricePaise: number; offer: { title: string } | null }[] }[] }>("catalog.store", { slug: storeSlug });
    const card = store.sections.flatMap((s) => s.items).find((x) => x.id === v.productId);
    if (card) expect(card.offer?.title).toBe("Christmas week");
  });

  it("stops applying the offer once it has expired", async () => {
    const c = await newCustomer();
    await q(`update promotions set ends_at = now() - interval '1 minute' where id = $1`, [promoId]);
    const r = await quote(c.token, { addressId: c.addressId });
    expect(r.offerDiscountPaise).toBe(0);
    expect(r.stores[0]!.lines[0]!.unitPricePaise).toBe(v.pricePaise);
    await q(`update promotions set ends_at = now() + interval '7 days' where id = $1`, [promoId]);
  });

  it("combines with a coupon, records the seller-funded offer and keeps the books balanced", async () => {
    const c = await newCustomer();
    const off = Math.floor((v.pricePaise * 2000) / 10_000);
    const offerUnit = v.pricePaise - off;
    const r = await quote(c.token, { addressId: c.addressId, couponCode });
    expect(r.couponCode).toBe(couponCode);
    expect(r.couponDiscountPaise).toBe(2_000);
    expect(r.totalPaise).toBe(offerUnit * 2 - 2_000 + r.deliveryFeePaise);

    const placed = await place(c, [{ variantId: v.id, qty: 2 }], "online", { couponCode });
    expect(placed.totalPaise).toBe(r.totalPaise);
    const soId = placed.sellerOrderIds[0]!;
    const [item] = await q<{ unit_price_paise: string; line_total_paise: string; discount_paise: string; qty: number }>(
      `select unit_price_paise, line_total_paise, discount_paise, qty from order_items where seller_order_id = $1`,
      [soId],
    );
    expect(Number(item!.unit_price_paise)).toBe(v.pricePaise);
    expect(Number(item!.line_total_paise)).toBe(offerUnit * 2);
    expect(Number(item!.discount_paise)).toBe(2_000); // the coupon share only
    const [so] = await q<{ subtotal_paise: string; discount_paise: string; sub_order_no: string }>(
      `select subtotal_paise, discount_paise, sub_order_no from seller_orders where id = $1`,
      [soId],
    );
    expect(Number(so!.subtotal_paise)).toBe(offerUnit * 2);
    expect(Number(so!.discount_paise)).toBe(2_000);

    await ok("checkout.simulatePayment", { orderId: placed.orderId, outcome: "success" }, c.token);
    const [j] = await journals([soId]);
    expect(j!.debit).toBe(j!.credit);
    // The platform pays for its coupon; the shop pays for its own offer (it is already out of the sale).
    expect(j!.lines.find((l) => l.account === "marketing_expense")?.debit ?? 0).toBe(2_000);
    expect(j!.lines.find((l) => l.account === "gateway_clearing")?.debit).toBe(placed.totalPaise);

    const payouts = await ok<PayoutsOverview>("seller.payouts", {}, a.token);
    const row = payouts.lines.find((l) => l.subOrderNo === so!.sub_order_no)!;
    expect(row.discountFundedPaise).toBe(off * 2);
    expect(row.grossPaise).toBe(offerUnit * 2);

    const inv = await ok<SellerInvoice>("seller.invoice", { id: soId }, a.token);
    expect(inv.items[0]!.discountPaise).toBe(off * 2 + 2_000);
    expect(inv.items[0]!.totalPaise).toBe(offerUnit * 2 - 2_000);
  });

  it("pausing the offer takes it off straight away", async () => {
    await ok("promotions.pause", { id: promoId }, a.token);
    const c = await newCustomer();
    expect((await quote(c.token, { addressId: c.addressId })).offerDiscountPaise).toBe(0);
  });
});

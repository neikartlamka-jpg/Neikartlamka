import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { ORPCError } from "@orpc/server";
import { parsePointEwkb } from "@toumun/db";
import {
  commissionFor,
  expressDeadlines,
  resolveCommissionRule,
  sellerPayable,
  type CommissionRule,
} from "@toumun/domain";
import { orderNumber } from "@toumun/utils/text";
import { isProd } from "../../env";
import { badRequest, conflict, notFound, os, requireUser } from "../../orpc";
import { cashfreeEnabled } from "../../lib/cashfree";
import { paymentHandoff, settleCashfreeOrder } from "../payments/cashfree-order";
import { markPaymentFailed } from "../payments/payment-outcome";
import { notifyOrderPlaced, notifySellerOrdersConfirmed } from "../../lib/notify";
import { markOrderPaid } from "../orders/service";
import { priceLines } from "./price";
import { phoneKey } from "../../lib/coupon-usage";
import { getExpressConfig } from "../../lib/express-settings";
import { readPaymentFeeSetting, sellerAcceptMinutesSql } from "../../lib/platform-config";
import { COUPON_GUESS_MESSAGE, couponGuessingBlocked, noteCouponMiss } from "../../lib/coupon-guard";
import { trackTokenFor, trackTokenHash } from "../../lib/track-token";

type UserLike = { id: string; createdAt: Date | string; codBlocked?: boolean | null; verifiedPhone?: string | null };
const buyer = (u: UserLike) => ({
  id: u.id,
  createdAt: new Date(u.createdAt),
  codBlocked: Boolean(u.codBlocked),
  verifiedPhone: u.verifiedPhone ?? null,
});

/**
 * The buyer as the database has it now. The session's copy can be minutes old (cookie cache), so a block or a COD
 * block made by support takes effect on the very next quote and order (phase2plan.md 4.6).
 */
async function freshBuyer(db: Parameters<typeof priceLines>[0], userId: string) {
  const r = await db.execute<{ id: string; created_at: Date; cod_blocked: boolean; banned: boolean; verified_phone: string | null }>(
    sql`select id, created_at, cod_blocked, banned, case when phone_number_verified then phone_number end as verified_phone
      from users where id = ${userId}`,
  );
  const u = r.rows[0];
  if (!u || u.banned)
    throw new ORPCError("FORBIDDEN", { message: "This account is blocked. Please contact support." });
  return buyer({ id: u.id, createdAt: u.created_at, codBlocked: u.cod_blocked, verifiedPhone: u.verified_phone });
}

async function addressPoint(
  db: Parameters<typeof priceLines>[0],
  userId: string,
  addressId: string,
) {
  const r = await db.execute<{
    id: string;
    name: string;
    phone: string;
    line1: string;
    line2: string | null;
    landmark: string | null;
    locality: string;
    city: string;
    district: string;
    state_code: string;
    pincode: string;
    location: string;
  }>(sql`
    select id, name, phone, line1, line2, landmark, locality, city, district, state_code, pincode, location
    from addresses where id = ${addressId} and user_id = ${userId} and deleted_at is null`);
  const a = r.rows[0];
  if (!a) throw notFound("Address");
  const loc = await db.execute<{ is_express: boolean }>(sql`
    select is_express from localities where name = ${a.locality} and pincode = ${a.pincode} limit 1`);
  return {
    address: a,
    point: parsePointEwkb(a.location),
    expressLocality: loc.rows[0]?.is_express ?? false,
  };
}

/** The browser's or app install's random id (body first, then the apps' x-device-id header), if well formed. */
function deviceIdOf(fromBody: string | undefined, headers: Headers): string | null {
  const v = fromBody ?? headers.get("x-device-id") ?? "";
  return /^[A-Za-z0-9_-]{8,64}$/.test(v) ? v : null;
}

const quote = os.checkout.quote.handler(async ({ input, context }) => {
  const user = context.session?.user ?? null;
  const addr =
    input.addressId && user ? await addressPoint(context.db, user.id, input.addressId) : null;
  const point = addr ? addr.point : (input.point ?? null);
  // Coupon guessing: past the limit, the code isn't looked up at all (lib/coupon-guard.ts).
  const who = { userId: user?.id ?? null, ip: context.ip };
  const guessing = Boolean(input.couponCode) && (await couponGuessingBlocked(who));
  const r = await priceLines(context.db, {
    lines: input.lines,
    couponCode: guessing ? undefined : input.couponCode,
    paymentMethod: input.paymentMethod,
    point,
    user: user ? await freshBuyer(context.db, user.id) : null,
    expressLocality: addr?.expressLocality ?? false,
    place: addr ? { pincode: addr.address.pincode, locality: addr.address.locality } : null,
    phone: addr?.address.phone ?? null,
    deviceId: deviceIdOf(input.deviceId, context.headers),
  });
  if (guessing) return { ...r.quote, problems: [...r.quote.problems, COUPON_GUESS_MESSAGE] };
  if (r.unknownCoupon) await noteCouponMiss(who);
  return r.quote;
});

const place = os.checkout.place.use(requireUser).handler(async ({ input, context }) => {
  const { db, user } = context;

  // Same key twice (double tap, retry after a timeout) returns the same order.
  const prior = await db.execute<{
    id: string;
    order_no: string;
    total_paise: string;
    payment_method: string;
    payment_status: string;
    address: { name: string; phone: string };
  }>(sql`
    select id, order_no, total_paise, payment_method, payment_status, address from orders where user_id = ${user.id} and idempotency_key = ${input.idempotencyKey}`);
  if (prior.rows[0]) {
    const o = prior.rows[0];
    // Still waiting for payment (also after a failed attempt): hand back a payment so the customer can retry.
    const waiting =
      o.payment_method === "online" &&
      (o.payment_status === "pending" || o.payment_status === "failed") &&
      (await db.execute(sql`select 1 from seller_orders where order_id = ${o.id} and status = 'payment_pending' limit 1`)).rows.length > 0;
    const payment =
      waiting
        ? await paymentHandoff(db, {
            orderId: o.id,
            orderNo: o.order_no,
            userId: user.id,
            amountPaise: Number(o.total_paise),
            prefill: { name: o.address.name, contact: o.address.phone },
          })
        : null;
    return { orderId: o.id, orderNo: o.order_no, totalPaise: Number(o.total_paise), payment };
  }

  const me = await freshBuyer(db, user.id);
  const { address, point, expressLocality } = await addressPoint(db, user.id, input.addressId);

  // The one-hour deadlines (accept by, packed by, delivered by) are fixed on the order now and never change after.
  const deadlines = expressDeadlines(await getExpressConfig(db));
  const deviceId = deviceIdOf(input.deviceId, context.headers);
  const placed = await db.transaction(async (tx) => {
    // One order at a time per coupon, so two checkouts can't both take its last use (limits, phase2plan.md 4.9).
    if (input.couponCode) await tx.execute(sql`select id from coupons where code = ${input.couponCode} for update`);
    const pr = await priceLines(tx, {
      lines: input.lines,
      couponCode: input.couponCode,
      paymentMethod: input.paymentMethod,
      point,
      user: me,
      expressLocality,
      place: { pincode: address.pincode, locality: address.locality },
      phone: address.phone,
      deviceId,
    });
    if (pr.quote.problems.length) throw badRequest(pr.quote.problems[0]!);
    // A code the customer typed that no longer applies (used up, paused, expired, over a limit) stops the order,
    // so nobody pays more than the total they saw.
    if (input.couponCode && !pr.quote.couponCode)
      throw conflict(`${pr.quote.couponMessage ?? "This code can't be used on this order."} Please remove it or try another.`);
    const changed = pr.quote.stores.flatMap((s) => s.lines).find((l) => l.problem);
    if (changed) throw conflict(`${changed.title}: ${changed.problem}. Please review your cart.`);
    if (input.paymentMethod === "cod" && !pr.quote.cod.allowed)
      throw badRequest(pr.quote.cod.reason ?? "Cash on delivery isn't available for this order.");

    const rulesRows = await tx.execute<{
      id: string;
      scope: CommissionRule["scope"];
      category_path: string | null;
      seller_id: string | null;
      percent_bps: number;
      fixed_paise: string;
      min_paise: string | null;
      max_paise: string | null;
      priority: number;
      valid_from: Date;
      valid_to: Date | null;
    }>(sql`
      select * from commission_rules where status = 'active' and valid_from <= now() and (valid_to is null or valid_to > now())`);
    const rules: CommissionRule[] = rulesRows.rows.map((r) => ({
      id: r.id,
      scope: r.scope,
      categoryPath: r.category_path,
      sellerId: r.seller_id,
      percentBps: r.percent_bps,
      fixedPaise: Number(r.fixed_paise ?? 0),
      minPaise: r.min_paise == null ? null : Number(r.min_paise),
      maxPaise: r.max_paise == null ? null : Number(r.max_paise),
      priority: r.priority,
      validFrom: new Date(r.valid_from),
      validTo: r.valid_to ? new Date(r.valid_to) : null,
    }));

    // The payment fee setting is fixed on each seller order now; changing it later never touches this order.
    const feeSetting = await readPaymentFeeSetting(tx);

    const p = pr.priced;
    const platformFunded = p.couponFundedBy === "platform";
    const orderNo = orderNumber(new Date());
    const addressSnapshot = {
      name: address.name,
      phone: address.phone,
      line1: address.line1,
      line2: address.line2,
      landmark: address.landmark,
      locality: address.locality,
      city: address.city,
      district: address.district,
      stateCode: address.state_code,
      pincode: address.pincode,
    };
    const o = await tx.execute<{ id: string }>(sql`
      insert into orders (order_no, user_id, idempotency_key, address, delivery_point, payment_method, payment_status,
        subtotal_paise, discount_paise, delivery_fee_paise, cod_fee_paise, tax_paise, total_paise, coupon_code, coupon_funded_by)
      values (${orderNo}, ${user.id}, ${input.idempotencyKey}, ${JSON.stringify(addressSnapshot)}::jsonb,
        ST_SetSRID(ST_MakePoint(${point.lng}, ${point.lat}), 4326)::geography,
        ${input.paymentMethod}, ${input.paymentMethod === "cod" ? "cod_pending" : "pending"},
        ${p.subtotal}, ${p.couponDiscount}, ${p.deliveryFee}, ${p.codFee}, ${p.tax}, ${p.total},
        ${pr.quote.couponCode}, ${pr.quote.couponCode ? p.couponFundedBy : null})
      returning id`);
    // The tracking link: only its hash is stored (lib/track-token.ts).
    await tx.execute(sql`update orders set track_token = ${trackTokenHash(trackTokenFor(o.rows[0]!.id))} where id = ${o.rows[0]!.id}`);
    const orderId = o.rows[0]!.id;
    const initial = input.paymentMethod === "cod" ? "confirmed" : "payment_pending";
    const sellerOrderIds: string[] = [];

    for (const [k, ps] of p.stores.entries()) {
      const first = pr.rows.get(ps.lines[0]!.variantId)!;
      const itemRows = ps.lines.map((l) => {
        const r = pr.rows.get(l.variantId)!;
        // NEIKart pays for its special offers and platform coupons: the shop's sale is its price before them.
        const sellerSale =
          (platformFunded ? l.lineTotal : l.saleValue) + (pr.platformOfferVariants.has(l.variantId) ? l.promoDiscount : 0);
        // The own store never pays commission, whatever the rules say (phase2plan.md 4.18).
        const rule = r.is_platform_owned
          ? null
          : resolveCommissionRule(rules, {
              sellerId: r.seller_id,
              categoryPath: r.category_path,
              saleValue: sellerSale,
              at: new Date(),
            });
        return { l, r, rule, sellerSale, commission: rule ? commissionFor(rule, sellerSale) : 0 };
      });
      const pay = sellerPayable({
        lines: itemRows.map((x) => ({
          saleValue: x.sellerSale,
          gstRateBps: x.l.gstRateBps,
          commission: x.commission,
        })),
        seller: {
          gstRegistered: Boolean(first.gstin),
          hasPan: Boolean(first.pan_last4),
          tdsExempt: first.tds_exempt,
          platformOwned: first.is_platform_owned,
        },
        paymentFee: { ...feeSetting, paymentMethod: input.paymentMethod },
      });
      // The own store's sales are the owner's own revenue: no fee, and nothing recorded as if a shop paid one.
      const feeSnapshot = first.is_platform_owned ? { policy: "platform" as const, bps: 0 } : feeSetting;
      const codAmount = input.paymentMethod === "cod" ? ps.total + (k === 0 ? p.codFee : 0) : 0;
      // The 1-hour promise shown at checkout is fixed on the order: accept by +5, packed by +20, delivered by +60 minutes.
      const express = pr.quote.stores.find((qs) => qs.storeId === ps.storeId)?.express ?? false;
      const so = await tx.execute<{ id: string }>(sql`
        insert into seller_orders (order_id, sub_order_no, seller_id, store_id, status, subtotal_paise, discount_paise, delivery_fee_paise,
          tax_paise, total_paise, commission_paise, gst_on_commission_paise, tcs_paise, tds_paise,
          payment_fee_policy, payment_fee_bps, payment_fee_paise, gst_on_payment_fee_paise, payable_paise, cod_amount_paise, accept_by,
          promised_by, pack_by, delivery_fee_rule_id)
        values (${orderId}, ${`${orderNo}-${k + 1}`}, ${first.seller_id}, ${ps.storeId}, ${initial}, ${ps.subtotal}, ${ps.discount}, ${ps.deliveryFee},
          ${ps.tax}, ${ps.total}, ${pay.commission}, ${pay.gstOnCommission}, ${pay.tcs}, ${pay.tds},
          ${feeSnapshot.policy}, ${feeSnapshot.bps}, ${pay.paymentFee}, ${pay.gstOnPaymentFee}, ${pay.payable}, ${codAmount},
          ${initial !== "confirmed" ? sql`null` : express ? sql`now() + make_interval(mins => ${deadlines.acceptMinutes})` : sql`now() + make_interval(mins => ${sellerAcceptMinutesSql})`},
          ${express ? sql`now() + make_interval(mins => ${deadlines.promiseMinutes})` : sql`null`},
          ${express ? sql`now() + make_interval(mins => ${deadlines.packByMinute})` : sql`null`},
          ${pr.deliveryFeeRuleIds.get(ps.storeId) ?? null})
        returning id`);
      const sellerOrderId = so.rows[0]!.id;
      sellerOrderIds.push(sellerOrderId);
      // Seller offers: unit_price is the shop's normal price and line_total is after the offer, so the
      // seller-funded offer is unit_price × qty − line_total. discount_paise holds only the coupon share.
      for (const x of itemRows) {
        const reserved = await tx.execute(sql`
          update inventory set reserved = reserved + ${x.l.qty}, updated_at = now()
          where variant_id = ${x.l.variantId} and on_hand - reserved >= ${x.l.qty} returning variant_id`);
        if (reserved.rows.length === 0)
          throw conflict(`${x.r.title} just sold out. Please review your cart.`);
        await tx.execute(sql`
          insert into order_items (seller_order_id, product_id, variant_id, title_snapshot, variant_label, image_key, sku, hsn_code, qty,
            unit_mrp_paise, unit_price_paise, discount_paise, gst_rate_bps, tax_paise, line_total_paise, commission_rule_id, commission_paise,
            category_path, return_window_days, promotion_id)
          values (${sellerOrderId}, ${x.r.product_id}, ${x.l.variantId}, ${x.r.title}, ${Object.values(x.r.options ?? {}).join(" · ") || null}, ${x.r.image_key},
            ${x.r.sku}, ${x.r.hsn_code}, ${x.l.qty}, ${x.l.unitMrp}, ${x.l.unitPrice}, ${x.l.discount}, ${x.l.gstRateBps}, ${x.l.tax},
            ${x.l.lineTotal}, ${x.rule?.id ?? null}, ${x.commission}, ${x.r.category_path}, ${x.r.return_window_days},
            ${pr.promotionIds.get(x.l.variantId) ?? null})`);
      }
      await tx.execute(sql`
        insert into order_status_history (seller_order_id, from_status, to_status, actor_type, actor_id, note)
        values (${sellerOrderId}, null, ${initial}, 'customer', ${user.id}, ${input.paymentMethod === "cod" ? "Pay on delivery" : null})`);
      await tx.execute(sql`insert into shipments (seller_order_id) values (${sellerOrderId})`);
    }

    if (pr.quote.couponCode) {
      await tx.execute(sql`
        insert into coupon_redemptions (coupon_id, user_id, order_id, discount_paise, phone, device_id)
        select id, ${user.id}, ${orderId}, ${p.couponDiscount}, ${phoneKey(address.phone)}, ${deviceId}
        from coupons where code = ${pr.quote.couponCode}`);
    }
    return { orderId, orderNo, total: p.total, initial, sellerOrderIds };
  });

  await notifyOrderPlaced(db, user.id, placed.orderNo, placed.total);
  if (placed.initial === "confirmed") await notifySellerOrdersConfirmed(db, placed.sellerOrderIds);

  const payment =
    input.paymentMethod === "online"
      ? await paymentHandoff(db, {
          orderId: placed.orderId,
          orderNo: placed.orderNo,
          userId: user.id,
          amountPaise: placed.total,
          prefill: { name: address.name, contact: address.phone },
        })
      : null;
  return { orderId: placed.orderId, orderNo: placed.orderNo, totalPaise: placed.total, payment };
});

const confirmPayment = os.checkout.confirmPayment
  .use(requireUser)
  .handler(async ({ input, context }) => {
    const { db, user } = context;
    const own = await db.execute<{ id: string }>(sql`
    select p.id from payments p join orders o on o.id = p.order_id
    where p.order_id = ${input.orderId} and o.user_id = ${user.id} and p.provider_order_id = ${input.providerOrderId} and p.provider = 'cashfree'`);
    if (!own.rows[0]) throw notFound("Payment");
    try {
      // Not paid yet (pending UPI, closed window): the webhook or the order page finishes it later.
      return await settleCashfreeOrder(db, {
        orderId: input.orderId,
        providerOrderId: input.providerOrderId,
      });
    } catch (e) {
      console.error("cashfree confirm failed", e);
      throw new ORPCError("BAD_REQUEST", {
        message:
          "We couldn't verify this payment yet. If money left your account, the order updates in a few minutes or it is refunded automatically.",
      });
    }
  });

const simulatePayment = os.checkout.simulatePayment
  .use(requireUser)
  .handler(async ({ input, context }) => {
    if (isProd || cashfreeEnabled) throw new ORPCError("FORBIDDEN", { message: "Not available." });
    const { db, user } = context;
    const r = await db.execute<{ provider_order_id: string }>(sql`
    select p.provider_order_id from payments p join orders o on o.id = p.order_id
    where p.order_id = ${input.orderId} and o.user_id = ${user.id} and p.provider = 'simulator' and p.status = 'created' limit 1`);
    const row = r.rows[0];
    if (!row) throw notFound("Payment");
    if (input.outcome === "failure") {
      // Same as a Cashfree failure webhook: the order turns 'failed' and its offer-code use is given back.
      await db.transaction((tx) =>
        markPaymentFailed(tx, {
          provider: "simulator",
          providerOrderId: row.provider_order_id,
          reason: "Declined in the payment simulator",
        }),
      );
      return { paid: false };
    }
    const confirmed = await db.transaction((tx) =>
      markOrderPaid(tx, {
        orderId: input.orderId,
        providerOrderId: row.provider_order_id,
        providerPaymentId: `sim_pay_${randomBytes(8).toString("hex")}`,
        method: "upi",
      }),
    );
    await notifySellerOrdersConfirmed(db, confirmed);
    return { paid: true };
  });

export const checkoutRouter = { quote, place, confirmPayment, simulatePayment };

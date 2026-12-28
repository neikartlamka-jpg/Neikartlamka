import { sql } from "drizzle-orm";
import {
  canTransition,
  IllegalTransitionError,
  STATUS_LABEL,
  type OrderStatus,
} from "@toumun/domain";
import { PROMOTION_STATUSES } from "@toumun/contracts";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import { transitionSellerOrder } from "../orders/service";
import { decideCancelRequest } from "../orders/cancel-request";
import { audit, iso, num, tellSeller } from "./audit";
import { order, orders } from "./order-views";
import { adminCancelPart } from "./order-actions";
import { holdNewRefundsOverLimit } from "./refund-rules";

type PromoStatus = (typeof PROMOTION_STATUSES)[number];

// Promotions -----------------------------------------------------------------

const promotions = os.admin.promotions.use(requireStaff("marketing.manage")).handler(async ({ input, context }) => {
  const { db } = context;
  const r = await db.execute<{
    id: string;
    title: string;
    kind: "percent" | "flat";
    value: number;
    starts_at: Date;
    ends_at: Date;
    status: PromoStatus;
    reject_reason: string | null;
    store_name: string;
    seller_id: string;
    created_at: Date;
    products: { id: string; title: string; imageKey: string | null; pricePaise: string | null }[];
  }>(sql`
    select pr.id, pr.title, pr.kind, pr.value, pr.starts_at, pr.ends_at, pr.status, pr.reject_reason, st.name as store_name, st.seller_id, pr.created_at,
      coalesce((select json_agg(json_build_object('id', p.id, 'title', p.title,
          'imageKey', (select m.storage_key from media m where m.owner_type = 'product' and m.owner_id = p.id order by m.sort limit 1),
          'pricePaise', (select min(v.price_paise) from product_variants v where v.product_id = p.id and v.deleted_at is null)) order by p.title)
        from promotion_products pp join products p on p.id = pp.product_id where pp.promotion_id = pr.id), '[]') as products
    from promotions pr join stores st on st.id = pr.store_id
    where (${input.status ?? null}::text is null or pr.status = ${input.status ?? null})
    order by case pr.status when 'pending_review' then 0 else 1 end, pr.created_at desc limit 200`);
  const c = await db.execute<{ status: PromoStatus; n: number }>(
    sql`select status, count(*)::int as n from promotions group by status`,
  );
  return {
    items: r.rows.map((p) => ({
      id: p.id,
      title: p.title,
      kind: p.kind,
      value: p.value,
      startsAt: iso(p.starts_at),
      endsAt: iso(p.ends_at),
      status: p.status,
      rejectReason: p.reject_reason,
      storeName: p.store_name,
      sellerId: p.seller_id,
      createdAt: iso(p.created_at),
      products: p.products.map((x) => ({
        id: x.id,
        title: x.title,
        imageKey: x.imageKey,
        pricePaise: x.pricePaise === null ? null : num(x.pricePaise),
      })),
    })),
    counts: Object.fromEntries(
      PROMOTION_STATUSES.map((s) => [s, c.rows.find((x) => x.status === s)?.n ?? 0]),
    ) as Record<PromoStatus, number>,
  };
});

const promotionDecision = os.admin.promotionDecision
  .use(requireStaff("marketing.manage"))
  .handler(async ({ input, context }) => {
    if (input.decision === "reject" && !input.reason)
      throw badRequest("Write the reason so the shop can fix the offer.");
    return context.db.transaction(async (tx) => {
      const to: PromoStatus = input.decision === "approve" ? "approved" : "rejected";
      const r = await tx.execute<{ title: string; seller_id: string }>(sql`
      update promotions pr set status = ${to}, reject_reason = ${input.decision === "approve" ? null : input.reason!}
      from stores st where st.id = pr.store_id and pr.id = ${input.id} and pr.status = 'pending_review'
      returning pr.title, st.seller_id`);
      const p = r.rows[0];
      if (!p)
        throw conflict("This offer isn't waiting for review any more. Refresh to see the latest.");
      await audit(tx, context, {
        action: `promotion.${input.decision}`,
        entityType: "promotion",
        entityId: input.id,
        after: { status: to },
        reason: input.reason ?? null,
      });
      await tellSeller(
        tx,
        p.seller_id,
        input.decision === "approve" ? "Offer approved" : "Offer not approved",
        input.decision === "approve"
          ? `“${p.title}” will run on the dates you chose.`
          : `“${p.title}” wasn't approved: ${input.reason}`,
        "/promotions",
      );
      return { status: to };
    });
  });

// Orders ---------------------------------------------------------------------

// The order list and order page live in order-views.ts.

/** Moves one shop's part of an order along the shared state machine, as the admin. */
const orderTransition = os.admin.orderTransition
  .use(requireStaff("orders.manage"))
  .handler(async ({ input, context }) => {
    if ((input.to === "cancelled" || input.to === "rejected") && !input.note)
      throw badRequest("Write the reason. The customer and shop see it.");
    try {
      return await context.db.transaction(async (tx) => {
        const r = await tx.execute<{ seller_id: string; sub_order_no: string; status: OrderStatus }>(
          sql`select seller_id, sub_order_no, status from seller_orders where id = ${input.sellerOrderId}`,
        );
        const so = r.rows[0];
        if (!so) throw notFound("Order");
        if (so.status === "return_rejected")
          throw badRequest("Overrule a rejected return from the Returns page, so a rider is sent to collect it.");
        if (input.to === "delivered") {
          // An illegal move stays a conflict; the legal one (out for delivery → delivered) needs evidence, so it has its own action.
          if (!canTransition(so.status, "delivered", "admin")) throw conflict("This order has moved on. Refresh to see what can be done now.");
          throw badRequest("Use “Mark delivered” on the order: it asks for the reason and the evidence.");
        }
        if (input.to === "cancelled") {
          // Same path as the order page's Cancel: refunds above the limit wait for a second person.
          const res = await adminCancelPart(tx, context, input.sellerOrderId, input.note!);
          if (!res.ok) throw conflict(res.why);
          return { from: so.status, to: "cancelled" as const };
        }
        const out = await transitionSellerOrder(tx, {
          sellerOrderId: input.sellerOrderId,
          to: input.to,
          actor: "admin",
          actorId: context.user.id,
          note: input.note ?? null,
        });
        // A refund this move queued (rejected, return received, back at the shop) above the limit waits for a second person.
        const held = await holdNewRefundsOverLimit(
          tx,
          context,
          input.sellerOrderId,
          `${STATUS_LABEL[out.to]} by NEIKart${input.note ? `: ${input.note}` : ""}`,
        );
        await audit(tx, context, {
          action: "order.transition",
          entityType: "seller_order",
          entityId: input.sellerOrderId,
          before: { status: out.from },
          after: { status: out.to, refundsHeldForApproval: held },
          reason: input.note ?? null,
        });
        await tellSeller(
          tx,
          so.seller_id,
          `Order ${so.sub_order_no}: ${STATUS_LABEL[out.to]}`,
          `NEIKart support moved this order to “${STATUS_LABEL[out.to]}”.${input.note ? ` ${input.note}` : ""}`,
          "/orders",
        );
        return out;
      });
    } catch (e) {
      if (e instanceof IllegalTransitionError)
        throw conflict("This order has moved on. Refresh to see what can be done now.");
      throw e;
    }
  });

/** The admin decides a customer's cancellation request (e.g. the shop didn't answer). */
const orderCancelRequestDecision = os.admin.orderCancelRequestDecision
  .use(requireStaff("orders.manage"))
  .handler(async ({ input, context }) => {
    if (input.decision === "reject" && !input.note)
      throw badRequest("Write the reason. The customer sees it.");
    const status = await decideCancelRequest(
      context.db,
      {
        sellerOrderId: input.sellerOrderId,
        decision: input.decision,
        note: input.note ?? null,
        actor: "admin",
        actorId: context.user.id,
      },
      async (tx) => {
        // A refund above the limit waits for a second person, also when it comes from approving a cancellation.
        const held = input.decision === "approve"
          ? await holdNewRefundsOverLimit(tx, context, input.sellerOrderId, `Cancelled at the customer's request${input.note ? `: ${input.note}` : ""}`)
          : 0;
        await audit(tx, context, {
          action: `order.cancel_request.${input.decision}`,
          entityType: "seller_order",
          entityId: input.sellerOrderId,
          after: { cancelRequestStatus: input.decision === "approve" ? "approved" : "rejected", refundsHeldForApproval: held },
          reason: input.note ?? null,
        });
      },
    );
    return { status };
  });

export const ordersAdminRouter = { promotions, promotionDecision, orders, order, orderTransition, orderCancelRequestDecision };

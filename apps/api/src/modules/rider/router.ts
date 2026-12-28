import { timingSafeEqual } from "node:crypto";
import { acceptVersionString } from "../../lib/legal-versions";
import { sql } from "drizzle-orm";
import { ORPCError } from "@orpc/server";
import { bareLandmark, IllegalTransitionError, routeOrder, type OrderStatus } from "@toumun/domain";
import { parsePointEwkb } from "@toumun/db";
import { MAX_DELIVERY_ATTEMPTS } from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { notifyRefundAwaiting } from "../../lib/order-alerts";
import { idempotent } from "../../lib/idempotency";
import { badRequest, conflict, notFound, os, requireRider } from "../../orpc";
import { deliveryOtp, journalForOrder, transitionSellerOrder } from "../orders/service";

type JobDb = {
  id: string; sub_order_no: string; status: OrderStatus; item_count: number; cod_amount_paise: string; payment_method: string;
  store_name: string; store_phone: string; store_line1: string; store_locality: string; store_point: string;
  address: { name: string; phone: string; line1: string; line2?: string | null; landmark?: string | null; locality: string };
  drop_point: string; distance_m: number; promised_by: Date | null; attempts: number; shipment_kind: "forward" | "return";
  store_id: string;
};

const SELECT_JOB = sql`
  select so.id, so.sub_order_no, so.status, so.cod_amount_paise, o.payment_method, so.promised_by, sh.attempts, sh.kind as shipment_kind, so.store_id,
    (select coalesce(sum(qty), 0)::int from order_items where seller_order_id = so.id) as item_count,
    st.name as store_name, st.phone as store_phone, st.line1 as store_line1, st.locality as store_locality, st.location as store_point,
    o.address, o.delivery_point as drop_point, ST_Distance(st.location, o.delivery_point) as distance_m
  from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id
  join shipments sh on sh.seller_order_id = so.id`;
const FORWARD = sql`sh.kind = 'forward'`;
const RETURN = sql`sh.kind = 'return'`;
/** A forward job can be taken from acceptance until it leaves the shop. */
const OFFERED = sql`('accepted','packed','ready_for_pickup')`;

/** Not yet collected: a delivery the shop is packing or has ready. Everything else the rider holds is on its way to its drop. */
const BEFORE_PICKUP: readonly OrderStatus[] = ["accepted", "packed", "ready_for_pickup"];

/**
 * The rider's own jobs in route order (R1, packages/domain routeOrder): pickups first, grouped by shop, then the
 * nearest next from the previous stop using the shop and delivery map points; promised time when a point is missing.
 */
function inRouteOrder(rows: JobDb[]) {
  const stops = rows.map((row) => {
    const job = toJob(row);
    const phase = job.kind === "delivery" && BEFORE_PICKUP.includes(job.status) ? ("pickup" as const) : ("drop" as const);
    const place = phase === "pickup" ? job.pickup : job.drop;
    // A shop is one place however its map point is stored; other places are matched by their point.
    const toShop = (phase === "pickup" && job.kind !== "return") || (phase === "drop" && job.kind !== "delivery");
    const placeKey = toShop ? `shop:${row.store_id}` : `pt:${place.point.lng.toFixed(5)},${place.point.lat.toFixed(5)}`;
    return { job: { ...job, nextStop: phase }, phase, placeKey, point: place.point, promisedBy: job.promisedBy };
  });
  return routeOrder(stops).map((s) => s.job);
}

const km = (m: number) => (m < 1000 ? `${Math.round(m / 50) * 50} m` : `${(m / 1000).toFixed(1)} km`);

const toJob = (j: JobDb) => {
  const shop = { name: j.store_name, phone: j.store_phone, address: `${j.store_line1}, ${j.store_locality}`, point: parsePointEwkb(j.store_point) };
  const customer = {
    name: j.address.name,
    phone: j.address.phone,
    address: [j.address.line1, j.address.line2, j.address.landmark ? `near ${bareLandmark(j.address.landmark)}` : null, j.address.locality].filter(Boolean).join(", "),
    point: parsePointEwkb(j.drop_point),
  };
  // A return is collected from the customer and taken to the shop; a failed delivery going back (RTO) ends at the shop too.
  const kind = j.shipment_kind === "return" ? ("return" as const) : j.status === "rto_initiated" ? ("rto" as const) : ("delivery" as const);
  return {
  sellerOrderId: j.id,
  subOrderNo: j.sub_order_no,
  status: j.status,
  itemCount: j.item_count,
  codAmountPaise: j.payment_method === "cod" && kind === "delivery" ? Number(j.cod_amount_paise) : 0,
  pickup: kind === "return" ? customer : shop,
  drop: kind === "delivery" ? customer : shop,
  kind,
  attempts: j.attempts,
  distanceText: km(j.distance_m),
  promisedBy: j.promised_by ? new Date(j.promised_by).toISOString() : null,
  minutesLeft: j.promised_by ? Math.floor((new Date(j.promised_by).getTime() - Date.now()) / 60_000) : null,
  };
};

/**
 * A job no rider has taken yet (phase3plan.md section 10, "rider job offers show the drop locality only"): the
 * customer's side shows only their locality and a point rounded to about a kilometre (enough to judge the trip);
 * name, phone and full address appear once a rider takes the job (`mine`). The shop's side stays: it's a business.
 */
const toOffer = (j: JobDb) => {
  const job = toJob(j);
  const p = job.kind === "return" ? job.pickup : job.drop;
  const rough = (n: number) => Math.round(n * 100) / 100;
  const hidden = { name: "", phone: "", address: j.address.locality, point: { lng: rough(p.point.lng), lat: rough(p.point.lat) } };
  return job.kind === "return" ? { ...job, pickup: hidden } : { ...job, drop: hidden };
};

/** Rider terms + privacy notice; the rider terms page may not be in the CMS yet (then version 1). */
async function riderTermsVersion(db: Db): Promise<string> {
  return acceptVersionString(db, "rider-terms");
}

async function hasRiderTerms(db: Db, userId: string): Promise<boolean> {
  const version = await riderTermsVersion(db);
  const r = await db.execute(sql`
    select 1 from consents where user_id = ${userId} and purpose = 'rider_terms' and notice_version = ${version} and withdrawn_at is null limit 1`);
  return r.rows.length > 0;
}

const jobs = os.rider.jobs.use(requireRider).handler(async ({ context }) => {
  const { db, user } = context;
  const [available, mine, stats, shift, termsAccepted, availableReturns, cashToday] = await Promise.all([
    // Offered from the moment the shop accepts (phase1plan.md 9.12), so the rider is at the counter when it's packed.
    db.execute<JobDb>(sql`${SELECT_JOB} where ${FORWARD} and sh.carrier = 'platform_rider' and so.status in ${OFFERED} and sh.rider_user_id is null
      order by so.promised_by nulls last, so.updated_at limit 50`),
    db.execute<JobDb>(sql`${SELECT_JOB} where sh.rider_user_id = ${user.id} and (
        (${FORWARD} and so.status in ('accepted','packed','ready_for_pickup','out_for_delivery','delivery_failed','rto_initiated'))
        or (${RETURN} and so.status = 'return_picked' and sh.delivered_at is null))
      order by so.updated_at`),
    db.execute<{ delivered: number; cash: string }>(sql`
      select count(*) filter (where sh.delivered_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')::int as delivered,
        (select coalesce(sum(amount_paise), 0) from cod_collections where rider_user_id = ${user.id} and deposited_at is null) as cash
      from shipments sh where sh.rider_user_id = ${user.id} and sh.kind = 'forward'`),
    db.execute<{ on_duty: boolean }>(sql`select on_duty from rider_shifts where user_id = ${user.id}`),
    hasRiderTerms(db, user.id),
    db.execute<JobDb>(sql`${SELECT_JOB} where ${RETURN} and so.status = 'return_approved' and sh.rider_user_id is null order by so.updated_at limit 50`),
    // End-of-day summary (R2): today's cash in Asia/Kolkata, not yet handed over. The deposit step is Phase 2.
    db.execute<{ seller_order_id: string; sub_order_no: string; amount_paise: string; collected_at: Date }>(sql`
      select c.seller_order_id, so.sub_order_no, c.amount_paise, c.collected_at from cod_collections c
      join seller_orders so on so.id = c.seller_order_id
      where c.rider_user_id = ${user.id} and c.deposited_at is null
        and c.collected_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'
      order by c.collected_at desc`),
  ]);
  const cashItems = cashToday.rows.map((c) => ({
    sellerOrderId: c.seller_order_id,
    subOrderNo: c.sub_order_no,
    amountPaise: Number(c.amount_paise),
    collectedAt: new Date(c.collected_at).toISOString(),
  }));
  return {
    available: available.rows.map(toOffer),
    mine: inRouteOrder(mine.rows),
    deliveredToday: stats.rows[0]?.delivered ?? 0,
    cashInHandPaise: Number(stats.rows[0]?.cash ?? 0),
    onDuty: shift.rows[0]?.on_duty ?? false,
    termsAccepted,
    availableReturns: availableReturns.rows.map(toOffer),
    cashToday: { items: cashItems, totalPaise: cashItems.reduce((n, c) => n + c.amountPaise, 0) },
  };
});

/** For the client's 1-hour Lamka town promise: jobs are only offered to riders who are on duty. */
const setOnDuty = os.rider.setOnDuty.use(requireRider).handler(async ({ input, context }) => {
  const { db, user, ip } = context;
  if (input.onDuty && !(await hasRiderTerms(db, user.id))) {
    if (!input.acceptTerms) throw badRequest("Please accept the rider terms and the privacy policy before your first duty.");
    await db.execute(sql`
      insert into consents (user_id, purpose, notice_version, channel, ip_address)
      values (${user.id}, 'rider_terms', ${await riderTermsVersion(db)}, ${input.channel}, ${ip})`);
  }
  await context.db.execute(sql`
    insert into rider_shifts (user_id, on_duty) values (${context.user.id}, ${input.onDuty})
    on conflict (user_id) do update set on_duty = excluded.on_duty, updated_at = now()`);
  return { onDuty: input.onDuty };
});

/** First on-duty rider to take an offered job gets it (phase1plan.md 9.12). Pickup follows once it's packed. */
const claim = os.rider.claim.use(requireRider).handler(async ({ input, context }) => {
  const { db, user } = context;
  const { idempotencyKey, ...request } = input;
  return idempotent(db, { scope: "rider.claim", userId: user.id, key: idempotencyKey, request }, async (tx) => {
    const duty = await tx.execute<{ on_duty: boolean }>(sql`select on_duty from rider_shifts where user_id = ${user.id}`);
    if (!duty.rows[0]?.on_duty) throw conflict("Go on duty to take jobs.");
    const claimed = await tx.execute(sql`
      update shipments sh set rider_user_id = ${user.id}, updated_at = now()
      from seller_orders so
      where so.id = sh.seller_order_id and sh.seller_order_id = ${input.sellerOrderId} and sh.kind = 'forward'
        and sh.carrier = 'platform_rider' and so.status in ${OFFERED}
        and (sh.rider_user_id is null or sh.rider_user_id = ${user.id})
      returning sh.id`);
    if (!claimed.rows[0]) throw conflict("Another rider has already taken this job.");
    await tx.execute(sql`
      insert into rider_job_offers (seller_order_id, rider_user_id, accepted_at) values (${input.sellerOrderId}, ${user.id}, now())
      on conflict (seller_order_id, rider_user_id) do update set accepted_at = coalesce(rider_job_offers.accepted_at, now())`);
    return { ok: true as const };
  });
});

/**
 * pickup, deliver and fail take an optional `idempotencyKey`: the rider app queues actions taken without
 * signal and replays them in order later, so a replay (or a retry after a lost answer) never applies twice.
 */
const pickup = os.rider.pickup.use(requireRider).handler(async ({ input, context }) => {
  const { db, user } = context;
  const { idempotencyKey, ...request } = input;
  return idempotent(db, { scope: "rider.pickup", userId: user.id, key: idempotencyKey, request }, async (tx) => {
    const claimed = await tx.execute(sql`
      update shipments set rider_user_id = ${user.id}, picked_at = now(), updated_at = now()
      where seller_order_id = ${input.sellerOrderId} and kind = 'forward' and (rider_user_id is null or rider_user_id = ${user.id})
      returning id`);
    if (!claimed.rows[0]) throw conflict("Another rider has already taken this delivery.");
    try {
      await transitionSellerOrder(tx, { sellerOrderId: input.sellerOrderId, to: "out_for_delivery", actor: "rider", actorId: user.id, note: null });
    } catch (e) {
      if (e instanceof IllegalTransitionError) throw conflict("This order isn't ready for pickup any more.");
      throw e;
    }
    return { ok: true as const };
  });
});

/** Wrong codes per order, kept in memory: 5 tries, then the rider must call support. */
const wrongTries = new Map<string, { n: number; at: number }>();

const deliver = os.rider.deliver.use(requireRider).handler(async ({ input, context }) => {
  const { db, user } = context;
  const { idempotencyKey, ...request } = input;
  return idempotent(db, { scope: "rider.deliver", userId: user.id, key: idempotencyKey, request }, async (tx) => {
    const own = await tx.execute<{ order_id: string; payment_method: string; cod_amount_paise: string; status: OrderStatus }>(sql`
      select so.order_id, o.payment_method, so.cod_amount_paise, so.status from shipments sh
      join seller_orders so on so.id = sh.seller_order_id join orders o on o.id = so.order_id
      where sh.seller_order_id = ${input.sellerOrderId} and sh.rider_user_id = ${user.id} and sh.kind = 'forward'`);
    const job = own.rows[0];
    if (!job) throw notFound("Delivery");

    // The code is always checked here on the server, also when the rider typed it offline and this is the replay.
    const tries = wrongTries.get(input.sellerOrderId);
    if (tries && tries.n >= 5 && Date.now() - tries.at < 30 * 60_000) {
      throw new ORPCError("TOO_MANY_REQUESTS", { message: "Too many wrong codes. Call support to finish this delivery." });
    }
    const expected = Buffer.from(deliveryOtp(input.sellerOrderId));
    if (!timingSafeEqual(expected, Buffer.from(input.otp.padEnd(4, "x").slice(0, 4)))) {
      wrongTries.set(input.sellerOrderId, { n: (tries?.n ?? 0) + 1, at: Date.now() });
      throw badRequest("That code doesn't match. Ask the customer to read it from their order page.");
    }
    wrongTries.delete(input.sellerOrderId);

    const isCod = job.payment_method === "cod";
    if (isCod && !input.cashCollected) throw badRequest("Collect the cash first, then confirm.");

    try {
      await transitionSellerOrder(tx, { sellerOrderId: input.sellerOrderId, to: "delivered", actor: "rider", actorId: user.id, note: null });
    } catch (e) {
      if (e instanceof IllegalTransitionError) throw conflict("This delivery is already closed.");
      throw e;
    }
    await tx.execute(sql`update shipments set delivered_at = now(), updated_at = now() where seller_order_id = ${input.sellerOrderId} and kind = 'forward'`);
    await tx.execute(sql`
      update products p set sold_count = p.sold_count + oi.qty from order_items oi where oi.seller_order_id = ${input.sellerOrderId} and p.id = oi.product_id`);
    if (isCod) {
      await tx.execute(sql`
        insert into cod_collections (seller_order_id, rider_user_id, amount_paise) values (${input.sellerOrderId}, ${user.id}, ${Number(job.cod_amount_paise)})
        on conflict (seller_order_id) do nothing`);
      await journalForOrder(tx, job.order_id, "cod_collect", input.sellerOrderId);
      // The order is fully paid once every live shop order has been handed over.
      await tx.execute(sql`
        update orders set payment_status = 'cod_collected', updated_at = now() where id = ${job.order_id} and not exists (
          select 1 from seller_orders where order_id = ${job.order_id} and status in ('confirmed','accepted','packed','ready_for_pickup','out_for_delivery','delivery_failed'))`);
    }
    return { ok: true as const };
  });
});

const fail = os.rider.fail.use(requireRider).handler(async ({ input, context }) => {
  const { db, user } = context;
  const { idempotencyKey, ...request } = input;
  return idempotent(db, { scope: "rider.fail", userId: user.id, key: idempotencyKey, request }, async (tx) => {
    const own = await tx.execute(sql`select 1 from shipments where seller_order_id = ${input.sellerOrderId} and rider_user_id = ${user.id} and kind = 'forward'`);
    if (!own.rows[0]) throw notFound("Delivery");
    try {
      await transitionSellerOrder(tx, { sellerOrderId: input.sellerOrderId, to: "delivery_failed", actor: "rider", actorId: user.id, note: input.reason });
    } catch (e) {
      if (e instanceof IllegalTransitionError) throw conflict("This delivery is already closed.");
      throw e;
    }
    await tx.execute(sql`update shipments set attempts = attempts + 1, failed_reason = ${input.reason}, updated_at = now() where seller_order_id = ${input.sellerOrderId} and kind = 'forward'`);
    return { ok: true as const };
  });
});

/** A step on a job this rider holds: locks the shipment, moves the order through the state machine. */
async function riderStep(
  tx: Tx,
  opts: { sellerOrderId: string; riderId: string; kind: "forward" | "return"; to: OrderStatus; note?: string | null; closed: string },
) {
  const own = await tx.execute(sql`
    select 1 from shipments where seller_order_id = ${opts.sellerOrderId} and rider_user_id = ${opts.riderId} and kind = ${opts.kind} for update`);
  if (!own.rows[0]) throw notFound(opts.kind === "return" ? "Return" : "Delivery");
  try {
    await transitionSellerOrder(tx, { sellerOrderId: opts.sellerOrderId, to: opts.to, actor: "rider", actorId: opts.riderId, note: opts.note ?? null });
  } catch (e) {
    if (e instanceof IllegalTransitionError) throw conflict(opts.closed);
    throw e;
  }
}

/** Failed delivery (R3): try again, up to MAX_DELIVERY_ATTEMPTS failed attempts in all. */
const reattempt = os.rider.reattempt.use(requireRider).handler(async ({ input, context }) => {
  const { db, user } = context;
  const { idempotencyKey, ...request } = input;
  return idempotent(db, { scope: "rider.reattempt", userId: user.id, key: idempotencyKey, request }, async (tx) => {
    const a = await tx.execute<{ attempts: number }>(sql`
      select attempts from shipments where seller_order_id = ${input.sellerOrderId} and rider_user_id = ${user.id} and kind = 'forward'`);
    if (a.rows[0] && a.rows[0].attempts >= MAX_DELIVERY_ATTEMPTS)
      throw conflict(`This delivery has failed ${MAX_DELIVERY_ATTEMPTS} times. Take it back to the shop.`);
    await riderStep(tx, { sellerOrderId: input.sellerOrderId, riderId: user.id, kind: "forward", to: "out_for_delivery", note: "Delivery re-attempt", closed: "This delivery isn't waiting for a re-attempt." });
    return { ok: true as const };
  });
});

/** Failed delivery (R3): give up and take the parcel back to the shop. */
const startRto = os.rider.startRto.use(requireRider).handler(async ({ input, context }) => {
  const { db, user } = context;
  const { idempotencyKey, ...request } = input;
  return idempotent(db, { scope: "rider.startRto", userId: user.id, key: idempotencyKey, request }, async (tx) => {
    await riderStep(tx, { sellerOrderId: input.sellerOrderId, riderId: user.id, kind: "forward", to: "rto_initiated", note: "Returning to the shop after a failed delivery", closed: "Only a failed delivery can go back to the shop." });
    return { ok: true as const };
  });
});

/** The parcel is back at the shop: stock goes back on the shelf and a paid order's refund waits for an admin. */
const finishRto = os.rider.finishRto.use(requireRider).handler(async ({ input, context }) => {
  const { db, user } = context;
  const { idempotencyKey, ...request } = input;
  const res = await idempotent(db, { scope: "rider.finishRto", userId: user.id, key: idempotencyKey, request }, async (tx) => {
    await riderStep(tx, { sellerOrderId: input.sellerOrderId, riderId: user.id, kind: "forward", to: "rto_delivered", note: "Handed back to the shop", closed: "This parcel isn't on its way back to the shop." });
    return { ok: true as const };
  });
  await notifyRefundAwaiting(db, input.sellerOrderId);
  return res;
});

/** Collect an approved return from the customer. Any on-duty rider may take an unclaimed one. */
const returnPickup = os.rider.returnPickup.use(requireRider).handler(async ({ input, context }) => {
  const { db, user } = context;
  const { idempotencyKey, ...request } = input;
  return idempotent(db, { scope: "rider.returnPickup", userId: user.id, key: idempotencyKey, request }, async (tx) => {
    const claimed = await tx.execute(sql`
      update shipments set rider_user_id = ${user.id}, picked_at = now(), updated_at = now()
      where seller_order_id = ${input.sellerOrderId} and kind = 'return' and (rider_user_id is null or rider_user_id = ${user.id})
      returning id`);
    if (!claimed.rows[0]) throw conflict("Another rider has already taken this return.");
    await riderStep(tx, { sellerOrderId: input.sellerOrderId, riderId: user.id, kind: "return", to: "return_picked", note: null, closed: "This return isn't waiting for pickup any more." });
    await tx.execute(sql`update returns set status = 'picked', picked_at = now(), updated_at = now() where seller_order_id = ${input.sellerOrderId}`);
    return { ok: true as const };
  });
});

/** Handed the return to the shop; the shop confirms it on its Returns tab. */
const returnDropped = os.rider.returnDropped.use(requireRider).handler(async ({ input, context }) => {
  const { db, user } = context;
  const { idempotencyKey, ...request } = input;
  return idempotent(db, { scope: "rider.returnDropped", userId: user.id, key: idempotencyKey, request }, async (tx) => {
    const r = await tx.execute(sql`
      update shipments set delivered_at = coalesce(delivered_at, now()), updated_at = now()
      where seller_order_id = ${input.sellerOrderId} and rider_user_id = ${user.id} and kind = 'return' and picked_at is not null
      returning id`);
    if (!r.rows[0]) throw notFound("Return");
    return { ok: true as const };
  });
});

export const riderRouter = { jobs, setOnDuty, claim, pickup, deliver, fail, reattempt, startRto, finishRto, returnPickup, returnDropped };

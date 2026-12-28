import { sql } from "drizzle-orm";
import { STATUS_LABEL, type OrderStatus } from "@toumun/domain";
import {
  SIGN_IN_METHOD_LABEL,
  SIGN_IN_METHODS,
  type DeliveryFeeRule,
  type OnTimeRow,
} from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import { tellRider } from "../rider/offers";
import { audit, iso, num } from "./audit";
import { COUNTS_AS_SALE } from "./overview";

const IST = sql`'Asia/Kolkata'`;

// Riders: reassignment (phase1plan.md 8.3 "the admin can reassign") ---------------------------------

/** A forward delivery can be handed to another rider from acceptance until it's delivered or back at the shop. */
const ASSIGNABLE: OrderStatus[] = [
  "accepted",
  "packed",
  "ready_for_pickup",
  "out_for_delivery",
  "delivery_failed",
  "rto_initiated",
];
export const canAssignRider = (status: OrderStatus, carrier: string | null) =>
  carrier === "platform_rider" && ASSIGNABLE.includes(status);

const riderOptions = os.admin.riderOptions.use(requireStaff(["orders.manage", "delivery.manage"])).handler(async ({ context }) => {
  const r = await context.db.execute<{
    id: string;
    name: string;
    phone_number: string | null;
    on_duty: boolean | null;
    active: number;
  }>(sql`
    select u.id, u.name, u.phone_number, rs.on_duty,
      (select count(*)::int from shipments sh join seller_orders so on so.id = sh.seller_order_id
        where sh.rider_user_id = u.id and sh.kind = 'forward' and so.status = any(${`{${ASSIGNABLE.join(",")}}`}::text[])) as active
    from users u left join rider_shifts rs on rs.user_id = u.id
    where ',' || u.role || ',' like '%,rider,%' and not u.banned
    order by rs.on_duty desc nulls last, u.name`);
  return r.rows.map((x) => ({
    id: x.id,
    name: x.name || "Rider",
    phone: x.phone_number,
    onDuty: Boolean(x.on_duty),
    activeJobs: x.active,
  }));
});

const assignRider = os.admin.assignRider.use(requireStaff(["orders.manage", "delivery.manage"])).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const r = await tx.execute<{
      id: string;
      status: OrderStatus;
      carrier: string;
      rider_user_id: string | null;
      sub_order_no: string;
      store_name: string;
      locality: string;
      old_name: string | null;
    }>(sql`
      select sh.id, so.status, sh.carrier, sh.rider_user_id, so.sub_order_no, st.name as store_name, o.address->>'locality' as locality, ou.name as old_name
      from shipments sh join seller_orders so on so.id = sh.seller_order_id join orders o on o.id = so.order_id join stores st on st.id = so.store_id
      left join users ou on ou.id = sh.rider_user_id
      where sh.seller_order_id = ${input.sellerOrderId} and sh.kind = 'forward'
      order by sh.created_at desc limit 1 for update of sh`);
    const sh = r.rows[0];
    if (!sh) throw notFound("Delivery");
    if (sh.carrier !== "platform_rider")
      throw conflict("This order goes by courier or with the shop, not with a NEIKart rider.");
    if (!ASSIGNABLE.includes(sh.status))
      throw conflict(
        "This delivery can't be given to a rider at this stage. Refresh to see where it is now.",
      );
    if (sh.rider_user_id === input.riderUserId)
      throw badRequest("This rider already has the delivery.");
    const rider = await tx.execute<{ name: string }>(sql`
      select name from users where id = ${input.riderUserId} and not banned and ',' || role || ',' like '%,rider,%'`);
    if (!rider.rows[0]) throw notFound("Rider");
    const riderName = rider.rows[0].name || "Rider";

    await tx.execute(
      sql`update shipments set rider_user_id = ${input.riderUserId}, updated_at = now() where id = ${sh.id}`,
    );
    await tx.execute(sql`
      insert into rider_job_offers (seller_order_id, rider_user_id, accepted_at) values (${input.sellerOrderId}, ${input.riderUserId}, now())
      on conflict (seller_order_id, rider_user_id) do update set accepted_at = now()`);
    await audit(tx, context, {
      action: "order.rider_assign",
      entityType: "seller_order",
      entityId: input.sellerOrderId,
      before: { riderUserId: sh.rider_user_id },
      after: { riderUserId: input.riderUserId },
      reason: input.reason,
    });
    await tellRider(
      tx,
      input.riderUserId,
      `Job given to you: ${sh.sub_order_no}`,
      `NEIKart support gave you ${sh.sub_order_no}: pick up at ${sh.store_name}, drop in ${sh.locality}.`,
    );
    if (sh.rider_user_id)
      await tellRider(
        tx,
        sh.rider_user_id,
        `Job moved: ${sh.sub_order_no}`,
        `NEIKart support gave ${sh.sub_order_no} to another rider. ${input.reason}`,
      );
    return { riderName, previousRiderName: sh.rider_user_id ? sh.old_name || "Rider" : null };
  });
});

// On-time report (9.12: "On-time rate per shop and per rider is a report from day one") ------------

type OnTimeDb = {
  id: string;
  name: string;
  delivered: number;
  late: number;
  late_minutes: string | null;
};

const toOnTime = (x: Omit<OnTimeDb, "id" | "name">) => ({
  delivered: x.delivered,
  onTime: x.delivered - x.late,
  late: x.late,
  onTimePercent: x.delivered ? Math.round(((x.delivered - x.late) / x.delivered) * 100) : null,
  avgLateMinutes: x.late && x.late_minutes != null ? Math.round(Number(x.late_minutes)) : null,
});

const onTimeReport = os.admin.onTimeReport.use(requireStaff("reports.view")).handler(async ({ input, context }) => {
  const { db } = context;
  // Only 1-hour orders carry a promise; older rows without delivered_late are judged by the times themselves.
  const base = sql`
    with d as (
      select so.store_id, st.name as store_name, sh.rider_user_id, ru.name as rider_name,
        coalesce(so.delivered_late, so.delivered_at > so.promised_by) as late,
        extract(epoch from (so.delivered_at - so.promised_by)) / 60 as late_min
      from seller_orders so join stores st on st.id = so.store_id
      left join lateral (select rider_user_id from shipments where seller_order_id = so.id and kind = 'forward' order by created_at desc limit 1) sh on true
      left join users ru on ru.id = sh.rider_user_id
      where so.promised_by is not null and so.delivered_at is not null
        and so.delivered_at >= now() - make_interval(days => ${input.days}))`;
  const agg = sql`count(*)::int as delivered, count(*) filter (where late)::int as late, avg(late_min) filter (where late) as late_minutes`;
  const [overall, shops, riders] = await Promise.all([
    db.execute<OnTimeDb>(sql`${base} select '' as id, '' as name, ${agg} from d`),
    db.execute<OnTimeDb>(
      sql`${base} select store_id as id, store_name as name, ${agg} from d group by store_id, store_name`,
    ),
    db.execute<OnTimeDb>(sql`${base} select rider_user_id as id, coalesce(nullif(rider_name, ''), 'Rider') as name, ${agg}
      from d where rider_user_id is not null group by rider_user_id, rider_name`),
  ]);
  // Worst first, so the shops and riders who need a call are at the top.
  const rows = (list: OnTimeDb[]): OnTimeRow[] =>
    list
      .map((x) => ({ id: x.id, name: x.name, ...toOnTime(x) }))
      .sort(
        (a, b) => (a.onTimePercent ?? 101) - (b.onTimePercent ?? 101) || b.delivered - a.delivered,
      );
  const [days, stages] = await Promise.all([onTimeByDay(db, input.days), onTimeStages(db, input.days)]);
  return {
    days: input.days,
    overall: toOnTime(overall.rows[0] ?? { delivered: 0, late: 0, late_minutes: null }),
    shops: rows(shops.rows),
    riders: rows(riders.rows),
    byDay: days,
    stages,
  };
});

/** One row per IST day in the period, oldest first, including days without 1-hour deliveries. */
export async function onTimeByDay(db: Db | Tx, days: number) {
  const r = await db.execute<{ date: string; delivered: number; late: number; late_minutes: string | null }>(sql`
    select to_char(d.day, 'YYYY-MM-DD') as date, count(so.id)::int as delivered,
      count(so.id) filter (where coalesce(so.delivered_late, so.delivered_at > so.promised_by))::int as late,
      avg(extract(epoch from (so.delivered_at - so.promised_by)) / 60) filter (where coalesce(so.delivered_late, so.delivered_at > so.promised_by)) as late_minutes
    from generate_series((now() at time zone ${IST})::date - ${days - 1}::int, (now() at time zone ${IST})::date, interval '1 day') d(day)
    left join seller_orders so on so.promised_by is not null and so.delivered_at is not null
      and (so.delivered_at at time zone ${IST})::date = d.day::date
    group by d.day order by d.day`);
  return r.rows.map((x) => ({ date: x.date, ...toOnTime(x) }));
}

/**
 * Where the hour goes (phase2plan.md 4.14, added 21 Dec): average minutes from placing the order to the shop
 * accepting, to packed, to the rider picking it up, and to delivery, for 1-hour orders delivered in the period.
 */
export async function onTimeStages(db: Db | Tx, days: number) {
  const r = await db.execute<{ accept: string | null; pack: string | null; pick: string | null; deliver: string | null }>(sql`
    with d as (
      select so.id, o.placed_at, so.delivered_at,
        (select min(h.created_at) from order_status_history h where h.seller_order_id = so.id and h.to_status = 'accepted') as accepted_at,
        (select min(h.created_at) from order_status_history h where h.seller_order_id = so.id and h.to_status = 'packed') as packed_at,
        coalesce((select picked_at from shipments where seller_order_id = so.id and kind = 'forward' order by created_at desc limit 1),
          (select min(h.created_at) from order_status_history h where h.seller_order_id = so.id and h.to_status = 'out_for_delivery')) as picked_at
      from seller_orders so join orders o on o.id = so.order_id
      where so.promised_by is not null and so.delivered_at is not null and so.delivered_at >= now() - make_interval(days => ${days}))
    select avg(extract(epoch from (accepted_at - placed_at)) / 60) as accept, avg(extract(epoch from (packed_at - placed_at)) / 60) as pack,
      avg(extract(epoch from (picked_at - placed_at)) / 60) as pick, avg(extract(epoch from (delivered_at - placed_at)) / 60) as deliver
    from d`);
  const x = r.rows[0];
  const round = (v: string | null | undefined) => (v == null ? null : Math.round(Number(v) * 10) / 10);
  return { accept: round(x?.accept), pack: round(x?.pack), pickUp: round(x?.pick), deliver: round(x?.deliver) };
}

// Sales feed (9.6: every order placed, "panel bell and 'Sales' feed") ------------------------------

const sales = os.admin.sales.use(requireStaff("orders.view")).handler(async ({ input, context }) => {
  const { db } = context;
  const before = input.before ? new Date(input.before) : null;
  // Paged by whole orders, so one checkout's shops never split across pages. Unpaid online orders aren't sales yet.
  const ords = await db.execute<{ id: string; placed_at: Date }>(sql`
    select o.id, o.placed_at from orders o
    where (${before}::timestamptz is null or o.placed_at < ${before}::timestamptz)
      and exists (select 1 from seller_orders so where so.order_id = o.id and so.status <> 'payment_pending')
    order by o.placed_at desc limit ${input.limit}`);
  const ids = ords.rows.map((o) => o.id);
  const r = ids.length
    ? await db.execute<{
        id: string;
        order_id: string;
        order_no: string;
        sub_order_no: string;
        store_name: string;
        locality: string;
        payment_method: "online" | "cod";
        total_paise: string;
        item_count: number;
        status: OrderStatus;
        promised_by: Date | null;
        placed_at: Date;
      }>(sql`
        select so.id, o.id as order_id, o.order_no, so.sub_order_no, st.name as store_name, o.address->>'locality' as locality,
          o.payment_method, so.total_paise, so.status, so.promised_by, o.placed_at,
          (select coalesce(sum(qty), 0)::int from order_items where seller_order_id = so.id) as item_count
        from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id
        where so.order_id = any(${`{${ids.join(",")}}`}::uuid[]) and so.status <> 'payment_pending'
        order by o.placed_at desc, so.sub_order_no`)
    : { rows: [] };
  const today = await db.execute<{ orders: number; gmv: string }>(sql`
    select count(distinct so.order_id)::int as orders, coalesce(sum(so.total_paise), 0) as gmv from seller_orders so
    where (so.created_at at time zone ${IST})::date = (now() at time zone ${IST})::date and ${COUNTS_AS_SALE}`);
  const last = ords.rows.at(-1);
  return {
    items: r.rows.map((x) => ({
      sellerOrderId: x.id,
      orderId: x.order_id,
      orderNo: x.order_no,
      subOrderNo: x.sub_order_no,
      storeName: x.store_name,
      locality: x.locality ?? "",
      paymentMethod: x.payment_method,
      totalPaise: num(x.total_paise),
      itemCount: x.item_count,
      status: x.status,
      statusLabel: STATUS_LABEL[x.status] ?? x.status,
      express: x.promised_by != null,
      placedAt: iso(x.placed_at),
    })),
    today: { orders: today.rows[0]?.orders ?? 0, gmvPaise: num(today.rows[0]?.gmv) },
    nextBefore: ords.rows.length === input.limit && last ? iso(last.placed_at) : null,
  };
});

// Sign-in statistics (9.13: "OTPs sent / sign-ins by method") --------------------------------------

const signInStats = os.admin.signInStats.use(requireStaff("system.view")).handler(async ({ input, context }) => {
  const { db } = context;
  const since = sql`((now() at time zone ${IST})::date - ${input.days - 1}::int)`;
  const [byMethod, daily] = await Promise.all([
    db.execute<{ event: string; method: string; n: number }>(sql`
      select event, method, sum(count)::int as n from auth_daily_stats where day >= ${since} group by event, method`),
    db.execute<{ date: string; otps: number; sign_ins: number }>(sql`
      select to_char(d.day, 'YYYY-MM-DD') as date,
        coalesce(sum(s.count) filter (where s.event = 'otp_sent'), 0)::int as otps,
        coalesce(sum(s.count) filter (where s.event = 'sign_in'), 0)::int as sign_ins
      from generate_series(${since}, (now() at time zone ${IST})::date, interval '1 day') d(day)
      left join auth_daily_stats s on s.day = d.day::date
      group by d.day order by d.day`),
  ]);
  const signIns = byMethod.rows.filter((x) => x.event === "sign_in");
  const known = new Set<string>(SIGN_IN_METHODS);
  const label = (m: string) =>
    known.has(m) ? SIGN_IN_METHOD_LABEL[m as (typeof SIGN_IN_METHODS)[number]] : m;
  const todayKey = daily.rows.at(-1)?.date;
  return {
    days: input.days,
    otpsSent: byMethod.rows.filter((x) => x.event === "otp_sent").reduce((n, x) => n + x.n, 0),
    otpsSentToday: daily.rows.find((d) => d.date === todayKey)?.otps ?? 0,
    signIns: signIns.reduce((n, x) => n + x.n, 0),
    byMethod: signIns
      .map((x) => ({ method: x.method, label: label(x.method), count: x.n }))
      .sort((a, b) => b.count - a.count),
    daily: daily.rows.map((d) => ({ date: d.date, otpsSent: d.otps, signIns: d.sign_ins })),
  };
});

// Delivery fee rules (9.7) ---------------------------------------------------------------------------

type RuleDb = {
  id: string;
  scope: DeliveryFeeRule["scope"];
  zone_id: string | null;
  zone_name: string | null;
  store_id: string | null;
  store_name: string | null;
  fee_paise: string;
  free_above_paise: string | null;
  per_km_paise: string | null;
  included_km: number;
  active: boolean;
  valid_from: Date;
  updated_at: Date;
};
const RULE_SELECT = sql`
  select r.id, r.scope, r.zone_id, z.name as zone_name, r.store_id, st.name as store_name, r.fee_paise, r.free_above_paise,
    r.per_km_paise, r.included_km, r.active, r.valid_from, r.updated_at
  from delivery_fee_rules r left join delivery_zones z on z.id = r.zone_id left join stores st on st.id = r.store_id`;
const toRule = (r: RuleDb): DeliveryFeeRule => ({
  id: r.id,
  scope: r.scope,
  zoneId: r.zone_id,
  zoneName: r.zone_name,
  storeId: r.store_id,
  storeName: r.store_name,
  feePaise: num(r.fee_paise),
  freeAbovePaise: r.free_above_paise == null ? null : num(r.free_above_paise),
  perKmPaise: r.per_km_paise == null ? null : num(r.per_km_paise),
  includedKm: r.included_km,
  active: r.active,
  validFrom: iso(r.valid_from),
  updatedAt: iso(r.updated_at),
});

async function loadRule(db: Db | Tx, id: string): Promise<DeliveryFeeRule> {
  const r = await db.execute<RuleDb>(sql`${RULE_SELECT} where r.id = ${id}`);
  return toRule(r.rows[0]!);
}

const deliveryFeeRules = os.admin.deliveryFeeRules
  .use(requireStaff("delivery.manage"))
  .handler(async ({ context }) => {
    const { db } = context;
    const [rules, zones, stores] = await Promise.all([
      db.execute<RuleDb>(sql`${RULE_SELECT}
      order by r.active desc, case r.scope when 'platform' then 0 when 'zone' then 1 else 2 end, z.name nulls first, st.name nulls first, r.updated_at desc`),
      db.execute<{ id: string; name: string }>(
        sql`select id, name from delivery_zones where store_id is null and active order by name`,
      ),
      db.execute<{ id: string; name: string }>(
        sql`select id, name from stores where deleted_at is null order by name`,
      ),
    ]);
    return { rules: rules.rows.map(toRule), zones: zones.rows, stores: stores.rows };
  });

/**
 * Adds or changes a rule. One active rule per target: turning a rule on switches off the older active rule for the
 * same platform / zone / shop, so the price a customer sees is never ambiguous. Past orders keep their own fee.
 */
const saveDeliveryFeeRule = os.admin.saveDeliveryFeeRule
  .use(requireStaff("delivery.manage"))
  .handler(async ({ input, context }) => {
    const zoneId = input.scope === "zone" ? input.zoneId : null;
    const storeId = input.scope === "store" ? input.storeId : null;
    if (input.scope === "zone" && !zoneId)
      throw badRequest("Choose the delivery zone this rule is for.");
    if (input.scope === "store" && !storeId) throw badRequest("Choose the shop this rule is for.");
    const validFrom = input.validFrom ? new Date(input.validFrom) : null;
    // A start date may be in the future (the rule waits); never back-dated, so past orders keep the charge they paid.
    if (validFrom && validFrom.getTime() < Date.now() - 5 * 60_000)
      throw badRequest("Choose a start time from now on. A rule never changes orders already placed.");
    if (input.perKmPaise === null && input.includedKm) throw badRequest("Set the charge per km, or leave the free distance at 0.");
    return context.db.transaction(async (tx) => {
      if (zoneId) {
        const z = await tx.execute(
          sql`select 1 from delivery_zones where id = ${zoneId} and store_id is null`,
        );
        if (!z.rows[0]) throw notFound("Delivery zone");
      }
      if (storeId) {
        const s = await tx.execute(
          sql`select 1 from stores where id = ${storeId} and deleted_at is null`,
        );
        if (!s.rows[0]) throw notFound("Shop");
      }
      let before: DeliveryFeeRule | null = null;
      let id = input.id;
      if (id) {
        const found = await tx.execute(
          sql`select 1 from delivery_fee_rules where id = ${id} for update`,
        );
        if (!found.rows[0]) throw notFound("Delivery rule");
        before = await loadRule(tx, id);
        await tx.execute(sql`
        update delivery_fee_rules set scope = ${input.scope}, zone_id = ${zoneId}, store_id = ${storeId}, fee_paise = ${input.feePaise},
          free_above_paise = ${input.freeAbovePaise}, per_km_paise = ${input.perKmPaise}, included_km = ${input.includedKm},
          active = ${input.active}, valid_from = coalesce(${validFrom?.toISOString() ?? null}::timestamptz, valid_from), updated_at = now()
        where id = ${id}`);
      } else {
        const ins = await tx.execute<{ id: string }>(sql`
        insert into delivery_fee_rules (scope, zone_id, store_id, fee_paise, free_above_paise, per_km_paise, included_km, active, valid_from, created_by)
        values (${input.scope}, ${zoneId}, ${storeId}, ${input.feePaise}, ${input.freeAbovePaise}, ${input.perKmPaise}, ${input.includedKm}, ${input.active},
          coalesce(${validFrom?.toISOString() ?? null}::timestamptz, now()), ${context.user.id})
        returning id`);
        id = ins.rows[0]!.id;
      }
      const sameTarget = sql`id <> ${id} and active and scope = ${input.scope}
          and zone_id is not distinct from ${zoneId}::uuid and store_id is not distinct from ${storeId}::uuid`;
      if (input.active && validFrom && validFrom.getTime() > Date.now())
        // Starts later: the current rule keeps pricing orders until then, and stops exactly when this one starts.
        await tx.execute(sql`
        update delivery_fee_rules set valid_to = ${validFrom.toISOString()}::timestamptz, updated_at = now()
        where ${sameTarget} and valid_from < ${validFrom.toISOString()}::timestamptz
          and (valid_to is null or valid_to > ${validFrom.toISOString()}::timestamptz)`);
      else if (input.active)
        await tx.execute(sql`update delivery_fee_rules set active = false, updated_at = now() where ${sameTarget}`);
      // The zone page shows the zone's charge: keep it equal to the zone rule that prices orders right now.
      if (zoneId)
        await tx.execute(sql`
        update delivery_zones z set delivery_fee_paise = r.fee_paise, updated_at = now()
        from (select fee_paise from delivery_fee_rules where scope = 'zone' and zone_id = ${zoneId} and active
                and valid_from <= now() and (valid_to is null or valid_to > now()) order by updated_at desc, id desc limit 1) r
        where z.id = ${zoneId} and z.delivery_fee_paise is distinct from r.fee_paise`);
      const after = await loadRule(tx, id);
      await audit(tx, context, {
        action: before ? "delivery_fee_rule.update" : "delivery_fee_rule.create",
        entityType: "delivery_fee_rule",
        entityId: id,
        before: before ?? undefined,
        after,
      });
      return after;
    });
  });

export const adminOpsRouter = {
  riderOptions,
  assignRider,
  onTimeReport,
  sales,
  signInStats,
  deliveryFeeRules,
  saveDeliveryFeeRule,
};

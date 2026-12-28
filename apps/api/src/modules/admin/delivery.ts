/**
 * Delivery and riders (phase2plan.md 4.11; one-hour delivery in Lamka town, added 21 Dec; phase1plan.md 9.7, 9.12).
 *
 * Areas: pincodes on/off (reason required, logged), delivery zones drawn as polygons (fee, ETA, minimum order), the
 * Lamka town localities where "within 1 hour" applies. One-hour settings (hours per weekday, last order time, minutes
 * to accept and pack, longest preparation, auto-cancel). Fee preview for a sample order. Riders: invite, zones,
 * active/inactive, today's jobs, cash in hand, performance. The day's assignment board, the live one-hour board,
 * "running late" and today's on-time rate for the dashboard, couriers and shipments.
 *
 * Permissions: managing areas, fees, riders and couriers needs delivery.manage; watching the live board and the
 * running-late list needs orders.view (support handles late orders); assigning riders uses admin.assignRider.
 */
import { sql } from "drizzle-orm";
import {
  deliveryHoursOn,
  expressClock,
  expressWindowOpen,
  insideDeliveryHours,
  STATUS_LABEL,
  type OrderStatus,
} from "@toumun/domain";
import type {
  AdminDeliveryRider,
  AdminRiderJob,
  BoardJob,
  DeliveryPincodeRow,
  DeliveryZoneRow,
  ExpressSettings,
  LiveOrder,
  RunningLateRow,
} from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { EXPRESS_SETTINGS_KEY, getExpressConfig } from "../../lib/express-settings";
import { effectiveFee, resolveDeliveryFeeRules } from "../../lib/delivery-fees";
import { maskPhone } from "../../lib/pii";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import { tellRider } from "../rider/offers";
import { audit, iso, isoOrNull, num } from "./audit";
import { canAssignRider } from "./ops";
import { trackingUrl } from "./order-views";

type Exec = Db | Tx;
const IST = sql`'Asia/Kolkata'`;
const TODAY_START = sql`(date_trunc('day', now() at time zone ${IST}) at time zone ${IST})`;
const OPEN_EXPRESS = ["confirmed", "accepted", "packed", "ready_for_pickup", "out_for_delivery"] as const;
const OPEN_EXPRESS_SQL = sql.raw(`(${OPEN_EXPRESS.map((s) => `'${s}'`).join(",")})`);
/** Rider jobs still to do (platform rider, forward). */
const RIDER_OPEN_SQL = sql.raw(`('accepted','packed','ready_for_pickup','out_for_delivery','delivery_failed','rto_initiated')`);
const IS_RIDER = (alias: string) => sql.raw(`(',' || ${alias}.role || ',' like '%,rider,%')`);

// Areas: pincodes -----------------------------------------------------------------------------------------------

async function pincodeRows(db: Exec, filter: { q?: string; serviceable?: boolean; pincode?: string }): Promise<DeliveryPincodeRow[]> {
  const like = filter.q ? `%${filter.q}%` : null;
  const r = await db.execute<{
    pincode: string;
    locality: string;
    district: string;
    is_serviceable: boolean;
    cod_allowed: boolean;
    localities: number;
    town: number;
    orders: number;
  }>(sql`
    select p.pincode, p.locality, p.district, p.is_serviceable, p.cod_allowed,
      (select count(*)::int from localities l where l.pincode = p.pincode) as localities,
      (select count(*)::int from localities l where l.pincode = p.pincode and l.is_express) as town,
      (select count(*)::int from orders o where o.address->>'pincode' = p.pincode and o.placed_at > now() - interval '30 days') as orders
    from pincodes p
    where (${filter.pincode ?? null}::text is null or p.pincode = ${filter.pincode ?? null})
      and (${like}::text is null or p.pincode like ${like} or p.locality ilike ${like} or p.district ilike ${like})
      and (${filter.serviceable ?? null}::boolean is null or p.is_serviceable = ${filter.serviceable ?? null})
    order by p.is_serviceable desc, (p.district ilike 'churachandpur') desc, p.pincode
    limit 300`);
  return r.rows.map((x) => ({
    pincode: x.pincode,
    locality: x.locality,
    district: x.district,
    serviceable: x.is_serviceable,
    codAllowed: x.cod_allowed,
    localities: x.localities,
    townLocalities: x.town,
    orders30d: x.orders,
  }));
}

const pincodes = os.admin.delivery.pincodes.use(requireStaff("delivery.manage")).handler(async ({ input, context }) => {
  const items = await pincodeRows(context.db, input);
  const c = await context.db.execute<{ on: number; off: number }>(sql`
    select count(*) filter (where is_serviceable)::int as on, count(*) filter (where not is_serviceable)::int as off from pincodes`);
  return { items, on: c.rows[0]?.on ?? 0, off: c.rows[0]?.off ?? 0 };
});

const setPincode = os.admin.delivery.setPincode.use(requireStaff("delivery.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const r = await tx.execute<{ is_serviceable: boolean }>(sql`select is_serviceable from pincodes where pincode = ${input.pincode} for update`);
    const before = r.rows[0];
    if (!before) throw notFound("Pincode");
    if (before.is_serviceable === input.serviceable)
      throw conflict(input.serviceable ? "Delivery to this pincode is already on." : "Delivery to this pincode is already off.");
    await tx.execute(sql`update pincodes set is_serviceable = ${input.serviceable} where pincode = ${input.pincode}`);
    await audit(tx, context, {
      action: input.serviceable ? "delivery.pincode_on" : "delivery.pincode_off",
      entityType: "pincode",
      entityId: input.pincode,
      before: { serviceable: before.is_serviceable },
      after: { serviceable: input.serviceable },
      reason: input.reason,
    });
    return (await pincodeRows(tx, { pincode: input.pincode }))[0]!;
  }),
);

// Areas: zones ------------------------------------------------------------------------------------------------

type ZoneDb = {
  id: string;
  name: string;
  geojson: string;
  delivery_fee_paise: string;
  min_order_paise: string;
  eta_minutes: number;
  active: boolean;
  km2: number;
  locality_names: string[] | null;
  riders: number;
  rules: number;
  updated_at: Date;
};

const ZONE_SELECT = sql`
  select z.id, z.name, ST_AsGeoJSON(z.area) as geojson, z.delivery_fee_paise, z.min_order_paise, z.eta_minutes, z.active,
    round((ST_Area(z.area) / 1000000)::numeric, 2)::float8 as km2,
    (select array_agg(l.name order by l.name) from localities l where ST_Covers(z.area, l.point)) as locality_names,
    (select count(*)::int from rider_zones rz where rz.zone_id = z.id) as riders,
    (select count(*)::int from delivery_fee_rules r where r.zone_id = z.id and r.active) as rules,
    z.updated_at
  from delivery_zones z`;

/** The outer ring of the first polygon, without the closing point. */
function ringOf(geojson: string): { lng: number; lat: number }[] {
  try {
    const g = JSON.parse(geojson) as { type: string; coordinates: unknown };
    const ring = ((g.type === "MultiPolygon" ? (g.coordinates as number[][][][])[0]?.[0] : (g.coordinates as number[][][])[0]) ?? []) as number[][];
    const pts = ring.map(([lng, lat]) => ({ lng: lng!, lat: lat! }));
    const first = pts[0];
    const last = pts.at(-1);
    return first && last && pts.length > 1 && first.lng === last.lng && first.lat === last.lat ? pts.slice(0, -1) : pts;
  } catch {
    return [];
  }
}

const toZone = (z: ZoneDb): DeliveryZoneRow => ({
  id: z.id,
  name: z.name,
  ring: ringOf(z.geojson),
  feePaise: num(z.delivery_fee_paise),
  minOrderPaise: num(z.min_order_paise),
  etaMinutes: z.eta_minutes,
  active: z.active,
  areaKm2: Number(z.km2),
  localityNames: z.locality_names ?? [],
  riders: z.riders,
  feeRules: z.rules,
  updatedAt: iso(z.updated_at),
});

async function localityRows(db: Exec) {
  const r = await db.execute<{ id: string; name: string; pincode: string; lng: number; lat: number; is_express: boolean }>(sql`
    select l.id, l.name, l.pincode, ST_X(l.point::geometry) as lng, ST_Y(l.point::geometry) as lat, l.is_express
    from localities l join pincodes p on p.pincode = l.pincode
    order by p.is_serviceable desc, l.pincode, l.name`);
  return r.rows.map((x) => ({ id: x.id, name: x.name, pincode: x.pincode, lng: Number(x.lng), lat: Number(x.lat), isExpress: x.is_express }));
}

const zones = os.admin.delivery.zones.use(requireStaff("delivery.manage")).handler(async ({ context }) => {
  const r = await context.db.execute<ZoneDb>(sql`${ZONE_SELECT} where z.store_id is null order by z.active desc, z.name`);
  return { items: r.rows.map(toZone), localities: await localityRows(context.db) };
});

/** WKT for a closed ring, 6 decimals (~10 cm). */
const polygonWkt = (ring: { lng: number; lat: number }[]) => {
  const pts = [...ring, ring[0]!].map((p) => `${p.lng.toFixed(6)} ${p.lat.toFixed(6)}`);
  return `POLYGON((${pts.join(", ")}))`;
};

/**
 * A zone's charge is priced through the fee rules (lib/delivery-fees.ts: shop exception, then zone, then platform), so
 * the zone form keeps one live zone rule in step with it. When the charge changes, the live rule is switched off and a
 * new one starts now, keeping its free-above and per-km settings. Orders already placed keep the fee and rule they were
 * priced with (orders snapshot both), so this never alters a past order.
 */
async function syncZoneFeeRule(tx: Tx, context: Parameters<typeof audit>[1], zoneId: string, feePaise: number, beforeFee: number | null) {
  const live = await tx.execute<{ id: string; fee_paise: string; free_above_paise: string | null; per_km_paise: string | null; included_km: number }>(sql`
    select id, fee_paise, free_above_paise, per_km_paise, included_km from delivery_fee_rules
    where scope = 'zone' and zone_id = ${zoneId} and active and valid_from <= now() and (valid_to is null or valid_to > now())
    order by updated_at desc, id desc limit 1`);
  const cur = live.rows[0];
  if (cur && Number(cur.fee_paise) === feePaise) return;
  if (cur && beforeFee === feePaise) return; // the charge was changed under Charges; the zone form didn't touch it
  await tx.execute(sql`update delivery_fee_rules set active = false, updated_at = now() where scope = 'zone' and zone_id = ${zoneId} and active`);
  const ins = await tx.execute<{ id: string }>(sql`
    insert into delivery_fee_rules (scope, zone_id, fee_paise, free_above_paise, per_km_paise, included_km, active, valid_from, created_by)
    values ('zone', ${zoneId}, ${feePaise}, ${cur?.free_above_paise ?? null}, ${cur?.per_km_paise ?? null}, ${cur?.included_km ?? 0}, true, now(), ${context.user.id})
    returning id`);
  await audit(tx, context, {
    action: "delivery_fee_rule.create",
    entityType: "delivery_fee_rule",
    entityId: ins.rows[0]!.id,
    before: cur ? { id: cur.id, feePaise: Number(cur.fee_paise) } : undefined,
    after: { scope: "zone", zoneId, feePaise, replaces: cur?.id ?? null },
    reason: "Zone charge changed in the zone form",
  });
}

const saveZone = os.admin.delivery.saveZone.use(requireStaff("delivery.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const wkt = polygonWkt(input.ring);
    const check = await tx.execute<{ valid: boolean; km2: number }>(sql`
      select ST_IsValid(ST_GeomFromText(${wkt}, 4326)) as valid, ST_Area(ST_GeomFromText(${wkt}, 4326)::geography) / 1000000 as km2`);
    const c = check.rows[0]!;
    if (!c.valid) throw badRequest("The outline crosses itself. Move the corners so the lines don't cross.");
    if (Number(c.km2) < 0.01) throw badRequest("The area is too small. Draw around the whole delivery area.");
    if (Number(c.km2) > 5000) throw badRequest("The area is too large for a delivery zone (over 5,000 km²). Check the corners.");
    const dup = await tx.execute(sql`
      select 1 from delivery_zones where store_id is null and lower(name) = lower(${input.name}) and id is distinct from ${input.id ?? null}::uuid`);
    if (dup.rows[0]) throw conflict("A zone with this name already exists. Choose another name.");
    let before: DeliveryZoneRow | undefined;
    let id = input.id;
    if (id) {
      const b = await tx.execute<ZoneDb>(sql`${ZONE_SELECT} where z.id = ${id} and z.store_id is null for update of z`);
      if (!b.rows[0]) throw notFound("Delivery zone");
      before = toZone(b.rows[0]);
      await tx.execute(sql`
        update delivery_zones set name = ${input.name}, area = ST_Multi(ST_GeomFromText(${wkt}, 4326))::geography,
          delivery_fee_paise = ${input.feePaise}, min_order_paise = ${input.minOrderPaise}, eta_minutes = ${input.etaMinutes},
          active = ${input.active}, updated_at = now()
        where id = ${id}`);
    } else {
      const ins = await tx.execute<{ id: string }>(sql`
        insert into delivery_zones (name, area, delivery_fee_paise, min_order_paise, eta_minutes, active)
        values (${input.name}, ST_Multi(ST_GeomFromText(${wkt}, 4326))::geography, ${input.feePaise}, ${input.minOrderPaise}, ${input.etaMinutes}, ${input.active})
        returning id`);
      id = ins.rows[0]!.id;
    }
    await syncZoneFeeRule(tx, context, id, input.feePaise, before?.feePaise ?? null);
    const after = toZone((await tx.execute<ZoneDb>(sql`${ZONE_SELECT} where z.id = ${id}`)).rows[0]!);
    await audit(tx, context, {
      action: before ? "delivery.zone_update" : "delivery.zone_create",
      entityType: "delivery_zone",
      entityId: id,
      before: before ? { ...before, ring: before.ring.length } : undefined,
      after: { ...after, ring: after.ring.length },
    });
    return after;
  }),
);

// Areas: Lamka town localities -----------------------------------------------------------------------------------

const localities = os.admin.delivery.localities.use(requireStaff("delivery.manage")).handler(async ({ context }) => localityRows(context.db));

const setTownLocalities = os.admin.delivery.setTownLocalities.use(requireStaff("delivery.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const ids = [...new Set(input.ids)];
    const known = await tx.execute<{ id: string; is_express: boolean; name: string }>(sql`select id, is_express, name from localities for update`);
    const set = new Set(ids);
    if (ids.some((id) => !known.rows.find((k) => k.id === id))) throw badRequest("One of the localities no longer exists. Refresh the page.");
    const add = known.rows.filter((k) => set.has(k.id) && !k.is_express);
    const remove = known.rows.filter((k) => !set.has(k.id) && k.is_express);
    if (!add.length && !remove.length) throw conflict("Nothing changed: Lamka town already has exactly these localities.");
    await tx.execute(sql`update localities set is_express = (id = any(${`{${ids.join(",")}}`}::uuid[]))`);
    await audit(tx, context, {
      action: "delivery.town_localities",
      entityType: "delivery_town",
      entityId: "lamka",
      before: { localities: known.rows.filter((k) => k.is_express).map((k) => k.name) },
      after: { added: add.map((k) => k.name), removed: remove.map((k) => k.name), total: ids.length },
      reason: input.reason,
    });
    return { added: add.length, removed: remove.length, total: ids.length };
  }),
);

const addLocality = os.admin.delivery.addLocality.use(requireStaff("delivery.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const p = await tx.execute<{ km: number }>(sql`
      select ST_Distance(centroid, ST_SetSRID(ST_MakePoint(${input.lng}, ${input.lat}), 4326)::geography) / 1000 as km from pincodes where pincode = ${input.pincode}`);
    if (!p.rows[0]) throw badRequest("We don't know this pincode. Choose one from the list.");
    if (Number(p.rows[0].km) > 40) throw badRequest("That point is more than 40 km from the pincode's centre. Check the latitude and longitude.");
    const dup = await tx.execute(sql`select 1 from localities where pincode = ${input.pincode} and lower(name) = lower(${input.name})`);
    if (dup.rows[0]) throw conflict("This locality is already in the list.");
    const ins = await tx.execute<{ id: string }>(sql`
      insert into localities (name, pincode, point, is_express) values (${input.name}, ${input.pincode},
        ST_SetSRID(ST_MakePoint(${input.lng}, ${input.lat}), 4326)::geography, ${input.isExpress}) returning id`);
    const id = ins.rows[0]!.id;
    await audit(tx, context, { action: "delivery.locality_add", entityType: "locality", entityId: id, after: input });
    return { id, name: input.name, pincode: input.pincode, lng: input.lng, lat: input.lat, isExpress: input.isExpress };
  }),
);

// One-hour settings ------------------------------------------------------------------------------------------------

async function loadExpressSettings(db: Exec): Promise<ExpressSettings> {
  const cfg = await getExpressConfig(db);
  const r = await db.execute<{ updated_at: Date; name: string | null }>(sql`
    select s.updated_at, u.name from settings s left join users u on u.id = s.updated_by where s.key = ${EXPRESS_SETTINGS_KEY}`);
  return { ...cfg, updatedAt: isoOrNull(r.rows[0]?.updated_at ?? null), updatedBy: r.rows[0]?.name ?? null };
}

const expressSettings = os.admin.delivery.expressSettings
  .use(requireStaff(["delivery.manage", "settings.manage", "orders.view"]))
  .handler(async ({ context }) => loadExpressSettings(context.db));

const saveExpressSettings = os.admin.delivery.saveExpressSettings
  .use(requireStaff(["delivery.manage", "settings.manage"]))
  .handler(async ({ input, context }) =>
    context.db.transaction(async (tx) => {
      const before = await getExpressConfig(tx);
      if (!input.hours.some((h) => h.open)) throw badRequest("Keep at least one delivery day open.");
      if (input.lastOrderMin !== null && !input.hours.some((h) => h.open && input.lastOrderMin! >= h.startMin && input.lastOrderMin! < h.endMin))
        throw badRequest("The last order time must fall inside the delivery hours of at least one open day.");
      await tx.execute(sql`
        insert into settings (key, value, updated_by, updated_at) values (${EXPRESS_SETTINGS_KEY}, ${JSON.stringify(input)}::jsonb, ${context.user.id}, now())
        on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`);
      await audit(tx, context, { action: "delivery.express_settings", entityType: "setting", entityId: EXPRESS_SETTINGS_KEY, before, after: input });
      return loadExpressSettings(tx);
    }),
  );

// Fee preview ------------------------------------------------------------------------------------------------------

const feePreview = os.admin.delivery.feePreview.use(requireStaff("delivery.manage")).handler(async ({ input, context }) => {
  const { db } = context;
  let point = input.point ?? null;
  let pointLabel = point ? `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}` : "";
  if (input.localityId) {
    const l = await db.execute<{ name: string; pincode: string; lng: number; lat: number }>(sql`
      select name, pincode, ST_X(point::geometry) as lng, ST_Y(point::geometry) as lat from localities where id = ${input.localityId}`);
    if (!l.rows[0]) throw notFound("Locality");
    point = { lng: Number(l.rows[0].lng), lat: Number(l.rows[0].lat) };
    pointLabel = `${l.rows[0].name}, ${l.rows[0].pincode}`;
  }
  if (!point) throw badRequest("Choose where the sample customer is.");
  const ids = [...new Set(input.shops.map((s) => s.storeId))];
  const st = await db.execute<{ id: string; name: string; delivery_fee_paise: string; free_delivery_above_paise: string | null }>(sql`
    select id, name, delivery_fee_paise, free_delivery_above_paise from stores where id = any(${`{${ids.join(",")}}`}::uuid[]) and deleted_at is null`);
  if (st.rows.length !== ids.length) throw notFound("Shop");
  const rules = await resolveDeliveryFeeRules(db, ids, point);
  const shops = input.shops.map((s) => {
    const store = st.rows.find((x) => x.id === s.storeId)!;
    const rule = rules.get(s.storeId);
    const f = effectiveFee(rule, {
      feePaise: num(store.delivery_fee_paise),
      freeAbovePaise: store.free_delivery_above_paise == null ? null : num(store.free_delivery_above_paise),
    });
    const free = f.freeAbovePaise != null && s.subtotalPaise >= f.freeAbovePaise;
    return {
      storeId: s.storeId,
      storeName: store.name,
      subtotalPaise: s.subtotalPaise,
      feePaise: f.feePaise,
      chargedPaise: free ? 0 : f.feePaise,
      freeAbovePaise: f.freeAbovePaise,
      source: f.scope,
      ruleId: f.ruleId,
      distanceKm: rule?.distanceKm ?? null,
    };
  });
  return { shops, totalPaise: shops.reduce((n, s) => n + s.chargedPaise, 0), pointLabel };
});

// Riders -----------------------------------------------------------------------------------------------------------

type RiderDb = {
  id: string;
  name: string;
  phone_number: string | null;
  active: boolean;
  on_duty: boolean | null;
  shift_at: Date | null;
  zones: { id: string; name: string }[] | null;
  active_jobs: number;
  today: number;
  cash: string;
  delivered30: number;
  late30: number;
  promised30: number;
  avg_min: string | null;
  failed30: number;
};

const RIDER_SELECT = sql`
  select u.id, u.name, u.phone_number, (${IS_RIDER("u")} and not u.banned) as active, rs.on_duty, rs.updated_at as shift_at,
    (select json_agg(json_build_object('id', z.id, 'name', z.name) order by z.name) from rider_zones rz join delivery_zones z on z.id = rz.zone_id where rz.rider_user_id = u.id) as zones,
    (select count(*)::int from shipments sh join seller_orders so on so.id = sh.seller_order_id
      where sh.rider_user_id = u.id and sh.kind = 'forward' and so.status in ${RIDER_OPEN_SQL}) as active_jobs,
    (select count(*)::int from shipments sh where sh.rider_user_id = u.id and sh.delivered_at >= ${TODAY_START}) as today,
    (select coalesce(sum(c.amount_paise), 0) from cod_collections c where c.rider_user_id = u.id and c.deposited_at is null) as cash,
    (select count(*)::int from shipments sh where sh.rider_user_id = u.id and sh.kind = 'forward' and sh.delivered_at > now() - interval '30 days') as delivered30,
    (select count(*)::int from shipments sh join seller_orders so on so.id = sh.seller_order_id
      where sh.rider_user_id = u.id and sh.kind = 'forward' and sh.delivered_at > now() - interval '30 days' and so.promised_by is not null
        and coalesce(so.delivered_late, so.delivered_at > so.promised_by)) as late30,
    (select count(*)::int from shipments sh join seller_orders so on so.id = sh.seller_order_id
      where sh.rider_user_id = u.id and sh.kind = 'forward' and sh.delivered_at > now() - interval '30 days' and so.promised_by is not null) as promised30,
    (select avg(extract(epoch from (sh.delivered_at - sh.picked_at)) / 60) from shipments sh
      where sh.rider_user_id = u.id and sh.kind = 'forward' and sh.delivered_at > now() - interval '30 days' and sh.picked_at is not null) as avg_min,
    (select count(*)::int from order_status_history h where h.actor_id = u.id and h.actor_type = 'rider' and h.to_status = 'delivery_failed'
      and h.created_at > now() - interval '30 days') as failed30
  from users u left join rider_shifts rs on rs.user_id = u.id`;
/** Riders, and former riders who still have a shift row (inactive). */
const RIDER_WHERE = sql`(${IS_RIDER("u")} or rs.user_id is not null)`;

const toRider = (x: RiderDb): AdminDeliveryRider => ({
  id: x.id,
  name: x.name || "Rider",
  phoneMasked: maskPhone(x.phone_number),
  phone: x.phone_number,
  active: x.active,
  onDuty: x.active && Boolean(x.on_duty),
  zones: x.zones ?? [],
  activeJobs: x.active_jobs,
  deliveredToday: x.today,
  cashInHandPaise: num(x.cash),
  lastSeenAt: isoOrNull(x.shift_at),
  delivered30d: x.delivered30,
  onTimePercent30d: x.promised30 ? Math.round(((x.promised30 - x.late30) / x.promised30) * 100) : null,
  avgDeliverMinutes30d: x.avg_min == null ? null : Math.round(Number(x.avg_min)),
  failed30d: x.failed30,
});

async function loadRider(db: Exec, id: string) {
  const r = await db.execute<RiderDb>(sql`${RIDER_SELECT} where u.id = ${id} and ${RIDER_WHERE}`);
  return r.rows[0] ? toRider(r.rows[0]) : null;
}

const platformZones = (db: Exec) =>
  db.execute<{ id: string; name: string }>(sql`select id, name from delivery_zones where store_id is null order by active desc, name`).then((r) => r.rows);

const riders = os.admin.delivery.riders.use(requireStaff("delivery.manage")).handler(async ({ context }) => {
  const r = await context.db.execute<RiderDb>(sql`${RIDER_SELECT} where ${RIDER_WHERE}
    order by (${IS_RIDER("u")} and not u.banned) desc, rs.on_duty desc nulls last, u.name`);
  return { items: r.rows.map(toRider), zones: await platformZones(context.db) };
});

type RiderJobDb = {
  seller_order_id: string;
  order_id: string;
  sub_order_no: string;
  store_name: string;
  drop_locality: string;
  status: OrderStatus;
  promised_by: Date | null;
  picked_at: Date | null;
  delivered_at: Date | null;
  cod: string;
};
const toJob = (j: RiderJobDb): AdminRiderJob => ({
  sellerOrderId: j.seller_order_id,
  orderId: j.order_id,
  subOrderNo: j.sub_order_no,
  storeName: j.store_name,
  dropLocality: j.drop_locality,
  status: j.status,
  statusLabel: STATUS_LABEL[j.status],
  express: j.promised_by != null,
  promisedBy: isoOrNull(j.promised_by),
  pickedAt: isoOrNull(j.picked_at),
  deliveredAt: isoOrNull(j.delivered_at),
  codPaise: num(j.cod),
});

const rider = os.admin.delivery.rider.use(requireStaff("delivery.manage")).handler(async ({ input, context }) => {
  const { db } = context;
  const row = await loadRider(db, input.id);
  if (!row) throw notFound("Rider");
  const [jobs, cash] = await Promise.all([
    db.execute<RiderJobDb>(sql`
      select so.id as seller_order_id, o.id as order_id, so.sub_order_no, st.name as store_name, coalesce(o.address->>'locality', '') as drop_locality,
        so.status, so.promised_by, sh.picked_at, sh.delivered_at, case when o.payment_method = 'cod' then so.cod_amount_paise else 0 end as cod
      from shipments sh join seller_orders so on so.id = sh.seller_order_id join orders o on o.id = so.order_id join stores st on st.id = so.store_id
      where sh.rider_user_id = ${input.id} and sh.kind = 'forward' and (so.status in ${RIDER_OPEN_SQL} or sh.delivered_at >= ${TODAY_START} or sh.updated_at >= ${TODAY_START})
      order by sh.delivered_at nulls first, so.promised_by nulls last, so.created_at`),
    db.execute<{ seller_order_id: string; sub_order_no: string; amount_paise: string; created_at: Date }>(sql`
      select c.seller_order_id, so.sub_order_no, c.amount_paise, c.collected_at as created_at from cod_collections c join seller_orders so on so.id = c.seller_order_id
      where c.rider_user_id = ${input.id} and c.deposited_at is null order by c.collected_at`),
  ]);
  return {
    ...row,
    jobsToday: jobs.rows.map(toJob),
    cash: cash.rows.map((c) => ({ sellerOrderId: c.seller_order_id, subOrderNo: c.sub_order_no, amountPaise: num(c.amount_paise), collectedAt: iso(c.created_at) })),
  };
});

async function setRiderZones(tx: Tx, riderId: string, zoneIds: string[]) {
  const ids = [...new Set(zoneIds)];
  if (ids.length) {
    const z = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from delivery_zones where store_id is null and id = any(${`{${ids.join(",")}}`}::uuid[])`);
    if (z.rows[0]!.n !== ids.length) throw badRequest("One of the zones no longer exists. Refresh the page.");
  }
  await tx.execute(sql`delete from rider_zones where rider_user_id = ${riderId}`);
  for (const zid of ids) await tx.execute(sql`insert into rider_zones (rider_user_id, zone_id) values (${riderId}, ${zid})`);
}

const roleList = (role: string) => role.split(",").map((x) => x.trim()).filter(Boolean);
const addRole = (role: string, r: string) => (roleList(role).includes(r) ? role : [...roleList(role), r].join(","));
const dropRole = (role: string, r: string) => roleList(role).filter((x) => x !== r).join(",") || "customer";

const inviteRider = os.admin.delivery.inviteRider.use(requireStaff("delivery.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const digits = input.phone.replace(/\D/g, "").slice(-10);
    const phone = `+91${digits}`;
    const existing = await tx.execute<{ id: string; role: string; banned: boolean }>(sql`select id, role, banned from users where phone_number = ${phone} for update`);
    let id: string;
    let created = false;
    const u = existing.rows[0];
    if (u) {
      if (u.banned) throw conflict("This account is blocked. Unblock it from Customers first.");
      if (roleList(u.role).includes("rider")) throw conflict("This person is already a rider.");
      id = u.id;
      await tx.execute(sql`update users set role = ${addRole(u.role, "rider")}, updated_at = now() where id = ${id}`);
    } else {
      const ins = await tx.execute<{ id: string }>(sql`
        insert into users (name, email, email_verified, phone_number, phone_number_verified, role)
        values (${input.name}, ${`${digits}@phone.toumunbazaar.invalid`}, false, ${phone}, false, 'customer,rider') returning id`);
      id = ins.rows[0]!.id;
      created = true;
    }
    await tx.execute(sql`insert into rider_shifts (user_id, on_duty) values (${id}, false) on conflict (user_id) do nothing`);
    await setRiderZones(tx, id, input.zoneIds);
    await audit(tx, context, {
      action: "rider.invite",
      entityType: "rider",
      entityId: id,
      after: { name: input.name, phone, zones: input.zoneIds.length, newAccount: created },
    });
    await tellRider(tx, id, "Welcome to NEIKart deliveries", "You can now take delivery jobs. Open the NEIKart seller app, sign in with this phone number and go on duty.");
    return { id, created };
  }),
);

const updateRider = os.admin.delivery.updateRider.use(requireStaff("delivery.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const r = await tx.execute<{ role: string }>(sql`
      select u.role from users u left join rider_shifts rs on rs.user_id = u.id where u.id = ${input.id} and ${RIDER_WHERE} for update of u`);
    const u = r.rows[0];
    if (!u) throw notFound("Rider");
    const before = (await loadRider(tx, input.id))!;
    if (input.active !== undefined && input.active !== before.active) {
      if (!input.active && before.activeJobs > 0)
        throw conflict(`${before.name} still has ${before.activeJobs} open ${before.activeJobs === 1 ? "delivery" : "deliveries"}. Give them to another rider first.`);
      await tx.execute(sql`update users set role = ${input.active ? addRole(u.role, "rider") : dropRole(u.role, "rider")}, updated_at = now() where id = ${input.id}`);
      await tx.execute(sql`
        insert into rider_shifts (user_id, on_duty) values (${input.id}, false)
        on conflict (user_id) do update set on_duty = case when ${input.active} then rider_shifts.on_duty else false end, updated_at = now()`);
      // Unanswered offers go away with the rider.
      if (!input.active) await tx.execute(sql`delete from rider_job_offers where rider_user_id = ${input.id} and accepted_at is null`);
    }
    if (input.zoneIds) await setRiderZones(tx, input.id, input.zoneIds);
    const after = (await loadRider(tx, input.id))!;
    await audit(tx, context, {
      action: "rider.update",
      entityType: "rider",
      entityId: input.id,
      before: { active: before.active, zones: before.zones.map((z) => z.name) },
      after: { active: after.active, zones: after.zones.map((z) => z.name) },
      reason: input.reason,
    });
    return after;
  }),
);

const setRiderDuty = os.admin.delivery.setRiderDuty.use(requireStaff("delivery.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const r = await tx.execute(sql`update rider_shifts set on_duty = false, updated_at = now() where user_id = ${input.id} and on_duty returning user_id`);
    if (!r.rows[0]) throw conflict("This rider is already off duty.");
    await tx.execute(sql`delete from rider_job_offers where rider_user_id = ${input.id} and accepted_at is null`);
    await audit(tx, context, { action: "rider.off_duty", entityType: "rider", entityId: input.id, after: { onDuty: false }, reason: input.reason });
    await tellRider(tx, input.id, "You were set off duty", `NEIKart support set you off duty: ${input.reason}`);
    return { ok: true as const };
  }),
);

// Assignment board -------------------------------------------------------------------------------------------------

type BoardDb = {
  seller_order_id: string;
  order_id: string;
  sub_order_no: string;
  store_name: string;
  store_locality: string | null;
  drop_locality: string | null;
  status: OrderStatus;
  promised_by: Date | null;
  placed_at: Date;
  rider_id: string | null;
  rider_name: string | null;
  cod: string;
};
const toBoard = (x: BoardDb): BoardJob => ({
  sellerOrderId: x.seller_order_id,
  orderId: x.order_id,
  subOrderNo: x.sub_order_no,
  storeName: x.store_name,
  storeLocality: x.store_locality ?? "",
  dropLocality: x.drop_locality ?? "",
  status: x.status,
  statusLabel: STATUS_LABEL[x.status],
  express: x.promised_by != null,
  promisedBy: isoOrNull(x.promised_by),
  placedAt: iso(x.placed_at),
  riderId: x.rider_id,
  riderName: x.rider_id ? x.rider_name || "Rider" : null,
  codPaise: num(x.cod),
});

const board = os.admin.delivery.board.use(requireStaff(["delivery.manage", "orders.manage"])).handler(async ({ context }) => {
  const { db } = context;
  const r = await db.execute<BoardDb>(sql`
    select so.id as seller_order_id, o.id as order_id, so.sub_order_no, st.name as store_name, st.locality as store_locality,
      o.address->>'locality' as drop_locality, so.status, so.promised_by, o.placed_at, sh.rider_user_id as rider_id, ru.name as rider_name,
      case when o.payment_method = 'cod' then so.cod_amount_paise else 0 end as cod
    from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id
    join lateral (select rider_user_id, carrier from shipments where seller_order_id = so.id and kind = 'forward' order by created_at desc limit 1) sh on true
    left join users ru on ru.id = sh.rider_user_id
    where sh.carrier = 'platform_rider' and so.status in ${RIDER_OPEN_SQL}
    order by so.promised_by nulls last, (so.status = 'ready_for_pickup') desc, o.placed_at
    limit 300`);
  const rs = await db.execute<{ id: string; name: string; on_duty: boolean | null; active_jobs: number; zones: string[] | null }>(sql`
    select u.id, u.name, rs.on_duty,
      (select count(*)::int from shipments sh join seller_orders so on so.id = sh.seller_order_id
        where sh.rider_user_id = u.id and sh.kind = 'forward' and so.status in ${RIDER_OPEN_SQL}) as active_jobs,
      (select array_agg(z.name order by z.name) from rider_zones rz join delivery_zones z on z.id = rz.zone_id where rz.rider_user_id = u.id) as zones
    from users u left join rider_shifts rs on rs.user_id = u.id
    where ${IS_RIDER("u")} and not u.banned order by rs.on_duty desc nulls last, u.name`);
  const jobs = r.rows.map(toBoard);
  return {
    unassigned: jobs.filter((j) => !j.riderId),
    assigned: jobs.filter((j) => j.riderId),
    riders: rs.rows.map((x) => ({ id: x.id, name: x.name || "Rider", onDuty: Boolean(x.on_duty), activeJobs: x.active_jobs, zones: x.zones ?? [] })),
  };
});

// Live one-hour board, running late, on-time today ------------------------------------------------------------------

type LiveDb = {
  seller_order_id: string;
  order_id: string;
  sub_order_no: string;
  store_name: string;
  store_phone: string | null;
  locality: string | null;
  status: OrderStatus;
  placed_at: Date;
  promised_by: Date;
  rider_id: string | null;
  rider_name: string | null;
  rider_phone: string | null;
  picked_at: Date | null;
  carrier: string | null;
};

async function openExpress(db: Exec): Promise<LiveDb[]> {
  const r = await db.execute<LiveDb>(sql`
    select so.id as seller_order_id, o.id as order_id, so.sub_order_no, st.name as store_name, st.phone as store_phone, o.address->>'locality' as locality,
      so.status, o.placed_at, so.promised_by, sh.rider_user_id as rider_id, ru.name as rider_name, ru.phone_number as rider_phone, sh.picked_at, sh.carrier
    from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id
    left join lateral (select rider_user_id, picked_at, carrier from shipments where seller_order_id = so.id and kind = 'forward' order by created_at desc limit 1) sh on true
    left join users ru on ru.id = sh.rider_user_id
    where so.promised_by is not null and so.status in ${OPEN_EXPRESS_SQL}
    order by so.promised_by`);
  return r.rows;
}

/** Where an open 1-hour order is waiting: the shop accepting, packing, a rider to take it, pickup, or the ride. */
const stageOf = (x: LiveDb): LiveOrder["stage"] =>
  x.status === "confirmed"
    ? "accept"
    : x.status === "accepted" || x.status === "packed"
      ? "pack"
      : x.status === "ready_for_pickup"
        ? x.rider_id
          ? "pickup"
          : "rider"
        : "deliver";

const personOf = (id: string | null, name: string | null, phone: string | null) => (id ? { id, name: name || "Rider", phone } : null);

const live = os.admin.delivery.live.use(requireStaff("orders.view")).handler(async ({ context }) => {
  const { db } = context;
  const now = new Date();
  const cfg = await getExpressConfig(db);
  const [rows, onDuty] = await Promise.all([
    openExpress(db),
    db.execute<{
      id: string;
      name: string;
      phone_number: string | null;
      since: Date | null;
      active_jobs: number;
      job: { sellerOrderId: string; orderId: string; subOrderNo: string; storeName: string; status: OrderStatus } | null;
    }>(sql`
      select u.id, u.name, u.phone_number, rs.updated_at as since,
        (select count(*)::int from shipments sh join seller_orders so on so.id = sh.seller_order_id
          where sh.rider_user_id = u.id and sh.kind = 'forward' and so.status in ${RIDER_OPEN_SQL}) as active_jobs,
        (select json_build_object('sellerOrderId', so.id, 'orderId', so.order_id, 'subOrderNo', so.sub_order_no, 'storeName', st.name, 'status', so.status)
          from shipments sh join seller_orders so on so.id = sh.seller_order_id join stores st on st.id = so.store_id
          where sh.rider_user_id = u.id and sh.kind = 'forward' and so.status in ${RIDER_OPEN_SQL}
          order by (so.status = 'out_for_delivery') desc, so.promised_by nulls last limit 1) as job
      from rider_shifts rs join users u on u.id = rs.user_id
      where rs.on_duty and not u.banned and ${IS_RIDER("u")} order by u.name`),
  ]);
  const orders: LiveOrder[] = rows.map((x) => {
    const c = expressClock({ placedAt: new Date(x.placed_at), promisedBy: new Date(x.promised_by) }, now, cfg.atRiskMinutes);
    return {
      sellerOrderId: x.seller_order_id,
      orderId: x.order_id,
      subOrderNo: x.sub_order_no,
      storeName: x.store_name,
      storePhone: x.store_phone,
      locality: x.locality ?? "",
      status: x.status,
      statusLabel: STATUS_LABEL[x.status],
      stage: stageOf(x),
      placedAt: iso(x.placed_at),
      promisedBy: iso(x.promised_by),
      minutesGone: c.minutesGone,
      minutesLeft: c.minutesLeft,
      state: c.state,
      rider: personOf(x.rider_id, x.rider_name, x.rider_phone),
    };
  });
  // Late first, then at risk, then the closest deadline.
  const rank = { late: 0, at_risk: 1, on_track: 2 } as const;
  orders.sort((a, b) => rank[a.state] - rank[b.state] || a.minutesLeft - b.minutesLeft);
  const insideHours = insideDeliveryHours(cfg, now);
  return {
    now: now.toISOString(),
    insideHours,
    windowOpen: expressWindowOpen(cfg, now),
    hoursToday: deliveryHoursOn(cfg, now),
    lastOrderMin: cfg.lastOrderMin,
    noRiderWarning: insideHours && onDuty.rows.length === 0,
    atRiskMinutes: cfg.atRiskMinutes,
    orders,
    riders: onDuty.rows.map((r) => ({
      id: r.id,
      name: r.name || "Rider",
      phone: r.phone_number,
      since: isoOrNull(r.since),
      activeJobs: r.active_jobs,
      currentJob: r.job ? { ...r.job, statusLabel: STATUS_LABEL[r.job.status] } : null,
    })),
    counts: {
      onTrack: orders.filter((o) => o.state === "on_track").length,
      atRisk: orders.filter((o) => o.state === "at_risk").length,
      late: orders.filter((o) => o.state === "late").length,
    },
  };
});

/** Exported for the dashboard module: the same rows as admin.delivery.runningLate. */
export async function runningLateRows(db: Exec, now = new Date()): Promise<RunningLateRow[]> {
  const cfg = await getExpressConfig(db);
  const rows = await openExpress(db);
  const out: RunningLateRow[] = [];
  for (const x of rows) {
    const c = expressClock({ placedAt: new Date(x.placed_at), promisedBy: new Date(x.promised_by) }, now, cfg.atRiskMinutes);
    const reason: RunningLateRow["reason"] | null =
      c.state === "late"
        ? "late"
        : x.status === "confirmed" && c.minutesGone >= cfg.acceptMinutes
          ? "not_accepted"
          : c.minutesGone >= cfg.atRiskMinutes && x.status !== "out_for_delivery" && !x.picked_at
            ? "not_picked_up"
            : null;
    if (!reason) continue;
    out.push({
      sellerOrderId: x.seller_order_id,
      orderId: x.order_id,
      subOrderNo: x.sub_order_no,
      storeName: x.store_name,
      storePhone: x.store_phone,
      reason,
      minutesGone: c.minutesGone,
      promisedBy: iso(x.promised_by),
      rider: personOf(x.rider_id, x.rider_name, x.rider_phone),
      canAssignRider: canAssignRider(x.status, x.carrier),
      href: `/orders/${x.order_id}`,
    });
  }
  const rank = { late: 0, not_picked_up: 1, not_accepted: 2 } as const;
  return out.sort((a, b) => rank[a.reason] - rank[b.reason] || b.minutesGone - a.minutesGone);
}

const runningLate = os.admin.delivery.runningLate.use(requireStaff("orders.view")).handler(async ({ context }) => runningLateRows(context.db));

/** Exported for the dashboard module: today's on-time rate of 1-hour deliveries (IST day). */
export async function onTimeTodayStats(db: Exec) {
  const r = await db.execute<{ delivered: number; late: number; open: number }>(sql`
    select count(*) filter (where so.delivered_at >= ${TODAY_START})::int as delivered,
      count(*) filter (where so.delivered_at >= ${TODAY_START} and coalesce(so.delivered_late, so.delivered_at > so.promised_by))::int as late,
      count(*) filter (where so.status in ${OPEN_EXPRESS_SQL})::int as open
    from seller_orders so where so.promised_by is not null and (so.delivered_at >= ${TODAY_START} or so.status in ${OPEN_EXPRESS_SQL})`);
  const x = r.rows[0] ?? { delivered: 0, late: 0, open: 0 };
  return {
    delivered: x.delivered,
    onTime: x.delivered - x.late,
    late: x.late,
    percent: x.delivered ? Math.round(((x.delivered - x.late) / x.delivered) * 100) : null,
    open: x.open,
  };
}

const onTimeToday = os.admin.delivery.onTimeToday.use(requireStaff(["orders.view", "reports.view"])).handler(async ({ context }) => onTimeTodayStats(context.db));

// Couriers and shipments --------------------------------------------------------------------------------------------

type CourierDb = { id: string; name: string; code: string; tracking_url_pattern: string | null; is_active: boolean; sort: number; shipments: number };
const COURIER_SELECT = sql`
  select c.id, c.name, c.code, c.tracking_url_pattern, c.is_active, c.sort, (select count(*)::int from shipments s where s.courier_id = c.id) as shipments
  from couriers c`;
const toCourier = (c: CourierDb) => ({
  id: c.id,
  name: c.name,
  code: c.code,
  trackingUrlPattern: c.tracking_url_pattern,
  isActive: c.is_active,
  sort: c.sort,
  shipments: c.shipments,
});

const couriers = os.admin.delivery.couriers.use(requireStaff("delivery.manage")).handler(async ({ context }) => {
  const r = await context.db.execute<CourierDb>(sql`${COURIER_SELECT} order by c.is_active desc, c.sort, c.name`);
  return r.rows.map(toCourier);
});

const saveCourier = os.admin.delivery.saveCourier.use(requireStaff("delivery.manage")).handler(async ({ input, context }) =>
  context.db.transaction(async (tx) => {
    const dup = await tx.execute(sql`
      select 1 from couriers where (lower(name) = lower(${input.name}) or code = ${input.code}) and id is distinct from ${input.id ?? null}::uuid`);
    if (dup.rows[0]) throw conflict("A courier with this name or code already exists.");
    let before: ReturnType<typeof toCourier> | undefined;
    let id = input.id;
    if (id) {
      const b = await tx.execute<CourierDb>(sql`${COURIER_SELECT} where c.id = ${id} for update of c`);
      if (!b.rows[0]) throw notFound("Courier");
      before = toCourier(b.rows[0]);
      await tx.execute(sql`
        update couriers set name = ${input.name}, code = ${input.code}, tracking_url_pattern = ${input.trackingUrlPattern},
          is_active = ${input.isActive}, sort = ${input.sort}, updated_at = now() where id = ${id}`);
    } else {
      const ins = await tx.execute<{ id: string }>(sql`
        insert into couriers (name, code, tracking_url_pattern, is_active, sort)
        values (${input.name}, ${input.code}, ${input.trackingUrlPattern}, ${input.isActive}, ${input.sort}) returning id`);
      id = ins.rows[0]!.id;
    }
    const after = toCourier((await tx.execute<CourierDb>(sql`${COURIER_SELECT} where c.id = ${id}`)).rows[0]!);
    await audit(tx, context, { action: before ? "courier.update" : "courier.create", entityType: "courier", entityId: id, before, after });
    return after;
  }),
);

const shipments = os.admin.delivery.shipments.use(requireStaff(["delivery.manage", "orders.view"])).handler(async ({ input, context }) => {
  const { db } = context;
  const like = input.q ? `%${input.q}%` : null;
  const where = sql`
    (${like}::text is null or s.awb ilike ${like} or so.sub_order_no ilike ${like} or st.name ilike ${like})
    and (${input.carrier ?? null}::text is null or s.carrier = ${input.carrier ?? null})
    and (${input.courierId ?? null}::uuid is null or s.courier_id = ${input.courierId ?? null})
    and (${input.kind ?? null}::text is null or s.kind = ${input.kind ?? null})
    and (${input.open ?? false}::boolean = false or (s.delivered_at is null and so.status not in ('cancelled', 'rejected', 'delivered', 'rto_delivered', 'refunded')))`;
  const from = sql`
    from shipments s join seller_orders so on so.id = s.seller_order_id join stores st on st.id = so.store_id
    left join couriers c on c.id = s.courier_id left join users ru on ru.id = s.rider_user_id`;
  const r = await db.execute<{
    id: string;
    seller_order_id: string;
    order_id: string;
    sub_order_no: string;
    store_name: string;
    kind: "forward" | "return";
    carrier: "platform_rider" | "seller" | "courier";
    courier_name: string | null;
    awb: string | null;
    pattern: string | null;
    rider_id: string | null;
    rider_name: string | null;
    status: OrderStatus;
    attempts: number;
    created_at: Date;
    picked_at: Date | null;
    delivered_at: Date | null;
  }>(sql`
    select s.id, so.id as seller_order_id, so.order_id, so.sub_order_no, st.name as store_name, s.kind, s.carrier, coalesce(c.name, s.courier_name) as courier_name,
      s.awb, c.tracking_url_pattern as pattern, s.rider_user_id as rider_id, ru.name as rider_name, so.status, s.attempts, s.created_at, s.picked_at, s.delivered_at
    ${from} where ${where}
    order by s.created_at desc limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`);
  const [total, list] = await Promise.all([
    db.execute<{ n: number }>(sql`select count(*)::int as n ${from} where ${where}`),
    db.execute<{ id: string; name: string }>(sql`select id, name from couriers order by sort, name`),
  ]);
  return {
    items: r.rows.map((x) => ({
      id: x.id,
      sellerOrderId: x.seller_order_id,
      orderId: x.order_id,
      subOrderNo: x.sub_order_no,
      storeName: x.store_name,
      kind: x.kind,
      carrier: x.carrier,
      courierName: x.courier_name,
      trackingNo: x.awb,
      trackingUrl: trackingUrl(x.pattern, x.awb),
      riderName: x.rider_id ? x.rider_name || "Rider" : null,
      status: x.status,
      statusLabel: STATUS_LABEL[x.status],
      attempts: x.attempts,
      createdAt: iso(x.created_at),
      pickedAt: isoOrNull(x.picked_at),
      deliveredAt: isoOrNull(x.delivered_at),
    })),
    total: total.rows[0]!.n,
    page: input.page,
    pageSize: input.pageSize,
    couriers: list.rows,
  };
});

export const deliveryAdminRouter = {
  delivery: {
    pincodes,
    setPincode,
    zones,
    saveZone,
    localities,
    setTownLocalities,
    addLocality,
    expressSettings,
    saveExpressSettings,
    feePreview,
    riders,
    rider,
    inviteRider,
    updateRider,
    setRiderDuty,
    board,
    live,
    runningLate,
    onTimeToday,
    couriers,
    saveCourier,
    shipments,
  },
};

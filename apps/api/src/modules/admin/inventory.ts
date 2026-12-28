import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  STOCK_FILTERS,
  TRANSFER_STATUSES,
  type CountDetail,
  type InventoryMovement,
  type ReceiptDetail,
  type ReceiptInput,
  type ReceiptRow,
  type StockLocation,
  type Supplier,
  type TransferDetail,
} from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { registerExport } from "../../lib/exports";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import { audit, type AdminActor } from "./audit";
import {
  assertLocation,
  assertOwnVariants,
  averageCost,
  docNo,
  iso,
  levelAt,
  likeOf,
  moveBetween,
  moveStock,
  variantLabel,
} from "./stock-moves";

/**
 * Inventory & warehouse (phase2plan.md 4.19; contract packages/contracts/src/admin-inventory.ts). Own store only:
 * every change goes through stock-moves.ts so each unit has a movement (who, when, why, where, supplier, cost).
 * Marketplace shops' stock is view-only (sellerStock). Every procedure needs inventory.manage; every change is audited.
 */

const INV = requireStaff("inventory.manage");
type Exec = Db | Tx;

/** Own-store variants (and their product) that aren't deleted. */
const OWN_VARIANTS = sql`
  product_variants v join products p on p.id = v.product_id and p.deleted_at is null
  join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id and se.is_platform_owned`;
const IMAGE = sql`(select m.storage_key from media m where m.owner_type = 'product' and m.owner_id = p.id and m.status = 'ready' order by m.sort limit 1)`;

const isUniqueViolation = (e: unknown) => {
  const x = e as { code?: string; cause?: { code?: string } };
  return x?.code === "23505" || x?.cause?.code === "23505";
};

/** Inserts with a fresh document number, retrying the rare clash. */
async function withDocNo<T>(tx: Tx, prefix: "SI" | "TR" | "SC", insert: (no: string) => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    const no = docNo(prefix);
    try {
      await tx.execute(sql`savepoint docno`);
      const out = await insert(no);
      await tx.execute(sql`release savepoint docno`);
      return out;
    } catch (e) {
      if (!isUniqueViolation(e) || i >= 4) throw e;
      await tx.execute(sql`rollback to savepoint docno`);
    }
  }
}

// Locations --------------------------------------------------------------------------------------------------------

async function loadLocations(db: Exec, id?: string): Promise<StockLocation[]> {
  const r = await db.execute<{
    id: string; name: string; code: string; address: string | null; is_default: boolean; is_active: boolean; units: number; value: string; skus: number;
  }>(sql`
    select l.id, l.name, l.code, l.address, l.is_default, l.is_active,
      coalesce(sum(sl.on_hand), 0)::int as units,
      coalesce(sum(sl.on_hand * v.cost_paise) filter (where v.cost_paise is not null), 0) as value,
      count(sl.variant_id) filter (where sl.on_hand > 0)::int as skus
    from stock_locations l left join stock_levels sl on sl.location_id = l.id left join product_variants v on v.id = sl.variant_id
    ${id ? sql`where l.id = ${id}` : sql``}
    group by l.id order by l.is_default desc, l.is_active desc, l.name`);
  return r.rows.map((l) => ({
    id: l.id,
    name: l.name,
    code: l.code,
    address: l.address,
    isDefault: l.is_default,
    isActive: l.is_active,
    units: l.units,
    valueAtCostPaise: Number(l.value),
    skus: l.skus,
  }));
}
const oneLocation = async (db: Exec, id: string) => {
  const [l] = await loadLocations(db, id);
  if (!l) throw notFound("Stock location");
  return l;
};

const locations = os.admin.inventory.locations.use(INV).handler(({ context }) => loadLocations(context.db));

const saveLocation = os.admin.inventory.saveLocation.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const before = input.id ? await oneLocation(tx, input.id) : null;
    let id = input.id;
    try {
      await tx.execute(sql`savepoint loc`);
      if (id) {
        await tx.execute(sql`
          update stock_locations set name = ${input.name}, code = ${input.code}, address = ${input.address || null}, updated_at = now() where id = ${id}`);
      } else {
        const r = await tx.execute<{ id: string }>(sql`
          insert into stock_locations (name, code, address) values (${input.name}, ${input.code}, ${input.address || null}) returning id`);
        id = r.rows[0]!.id;
      }
      await tx.execute(sql`release savepoint loc`);
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      await tx.execute(sql`rollback to savepoint loc`);
      throw badRequest("Another place already uses that name or short code. Choose a different one.");
    }
    const after = await oneLocation(tx, id!);
    await audit(tx, context, {
      action: before ? "inventory.location.update" : "inventory.location.create",
      entityType: "stock_location",
      entityId: id!,
      before: before ? { name: before.name, code: before.code, address: before.address } : undefined,
      after: { name: after.name, code: after.code, address: after.address },
    });
    return after;
  });
});

const setLocationActive = os.admin.inventory.setLocationActive.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const l = await oneLocation(tx, input.id);
    if (!input.active) {
      if (l.isDefault) throw badRequest("Orders are packed from this place. Choose another packing place first.");
      if (l.units > 0) throw badRequest(`${l.units} units are still here. Move them with a transfer first.`);
      const open = await tx.execute(sql`
        select 1 from stock_transfers where status in ('draft','sent') and (from_location_id = ${input.id} or to_location_id = ${input.id})
        union all select 1 from stock_counts where status in ('open','review') and location_id = ${input.id}
        union all select 1 from stock_receipts where status = 'draft' and location_id = ${input.id} limit 1`);
      if (open.rows[0]) throw badRequest("Finish or cancel the open transfers, counts and draft stock-ins for this place first.");
    }
    await tx.execute(sql`update stock_locations set is_active = ${input.active}, updated_at = now() where id = ${input.id}`);
    await audit(tx, context, {
      action: input.active ? "inventory.location.activate" : "inventory.location.deactivate",
      entityType: "stock_location",
      entityId: input.id,
      before: { isActive: l.isActive },
      after: { isActive: input.active },
    });
    return oneLocation(tx, input.id);
  });
});

const setDefaultLocation = os.admin.inventory.setDefaultLocation.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const l = await oneLocation(tx, input.id);
    if (!l.isActive) throw badRequest("Turn this place on before packing orders from it.");
    if (l.isDefault) return l;
    const prev = await tx.execute<{ id: string }>(sql`select id from stock_locations where is_default`);
    await tx.execute(sql`update stock_locations set is_default = false, updated_at = now() where is_default`);
    await tx.execute(sql`update stock_locations set is_default = true, updated_at = now() where id = ${input.id}`);
    // Online orders now take stock from here first (the total doesn't move, so stock_levels stay as they are).
    await tx.execute(sql`
      update inventory i set location_id = ${input.id}, updated_at = now()
      from ${OWN_VARIANTS} where v.id = i.variant_id and i.location_id is not null`);
    await audit(tx, context, {
      action: "inventory.location.default",
      entityType: "stock_location",
      entityId: input.id,
      before: { defaultLocationId: prev.rows[0]?.id ?? null },
      after: { defaultLocationId: input.id },
    });
    return oneLocation(tx, input.id);
  });
});

// Stock list -------------------------------------------------------------------------------------------------------

const STOCK_BASE = sql`
  select v.id as variant_id, p.id as product_id, p.title, v.options, v.sku, p.status as product_status, ${IMAGE} as image_key,
    coalesce(i.on_hand, 0)::int as on_hand, coalesce(i.reserved, 0)::int as held,
    greatest(coalesce(i.on_hand, 0) - coalesce(i.reserved, 0), 0)::int as available, coalesce(i.low_stock_at, 3)::int as low_at,
    v.cost_paise, case when v.cost_paise is null then null else coalesce(i.on_hand, 0) * v.cost_paise end as value,
    pl.name as packing_location, greatest(v.updated_at, coalesce(i.updated_at, v.updated_at)) as updated_at,
    (select json_agg(json_build_object('locationId', l.id, 'name', l.name, 'onHand', sl.on_hand) order by l.is_default desc, l.name)
       from stock_levels sl join stock_locations l on l.id = sl.location_id where sl.variant_id = v.id and sl.on_hand > 0) as by_location
  from ${OWN_VARIANTS} left join inventory i on i.variant_id = v.id left join stock_locations pl on pl.id = i.location_id
  where v.deleted_at is null and v.is_active`;

const STOCK_WHERE: Record<(typeof STOCK_FILTERS)[number], SQL> = {
  all: sql`true`,
  in: sql`available > 0`,
  low: sql`available > 0 and available <= low_at`,
  out: sql`available = 0`,
};
const STOCK_SORT: Record<string, SQL> = {
  title: sql`lower(title), variant_id`,
  available: sql`available`,
  value: sql`value`,
  updated: sql`updated_at`,
};

type StockDb = {
  variant_id: string; product_id: string; title: string; options: Record<string, string>; sku: string; product_status: string;
  image_key: string | null; on_hand: number; held: number; available: number; low_at: number; cost_paise: string | null; value: string | null;
  packing_location: string | null; updated_at: Date; by_location: { locationId: string; name: string; onHand: number }[] | null; total: number;
};
const toStockRow = (r: StockDb) => ({
  variantId: r.variant_id,
  productId: r.product_id,
  title: r.title,
  variantLabel: variantLabel(r.options),
  sku: r.sku,
  imageKey: r.image_key,
  productStatus: r.product_status,
  onHand: r.on_hand,
  held: r.held,
  available: r.available,
  lowStockAt: r.low_at,
  stock: r.available === 0 ? ("out" as const) : r.available <= r.low_at ? ("low" as const) : ("ok" as const),
  costPaise: r.cost_paise === null ? null : Number(r.cost_paise),
  valueAtCostPaise: r.value === null ? null : Number(r.value),
  packingLocation: r.packing_location,
  byLocation: r.by_location ?? [],
});

async function loadStock(db: Exec, input: { q?: string; filter: (typeof STOCK_FILTERS)[number]; locationId?: string; sort: string; dir: "asc" | "desc"; page: number; pageSize: number }) {
  const like = input.q ? likeOf(input.q) : null;
  const extra = sql`${like ? sql`and (title ilike ${like} or sku ilike ${like})` : sql``}
    ${input.locationId ? sql`and exists (select 1 from stock_levels x where x.variant_id = s.variant_id and x.location_id = ${input.locationId} and x.on_hand > 0)` : sql``}`;
  const order = STOCK_SORT[input.sort] ?? STOCK_SORT.title!;
  const dir = input.dir === "desc" ? sql`desc nulls last` : sql`asc nulls last`;
  const [rows, agg] = await Promise.all([
    db.execute<StockDb>(sql`
      with s as (${STOCK_BASE}) select *, count(*) over ()::int as total from s where ${STOCK_WHERE[input.filter]} ${extra}
      order by ${order} ${dir} limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    db.execute<{ skus: number; units: number; held: number; value: string; uncosted: number; low: number; out: number; all: number; in: number }>(sql`
      with s as (${STOCK_BASE}) select count(*)::int as skus, coalesce(sum(on_hand), 0)::int as units, coalesce(sum(held), 0)::int as held,
        coalesce(sum(value), 0) as value, count(*) filter (where cost_paise is null)::int as uncosted,
        count(*) filter (where ${STOCK_WHERE.low})::int as low, count(*) filter (where ${STOCK_WHERE.out})::int as out,
        count(*) filter (where true ${extra})::int as "all", count(*) filter (where ${STOCK_WHERE.in} ${extra})::int as "in"
      from s`),
  ]);
  const a = agg.rows[0]!;
  return {
    items: rows.rows.map(toStockRow),
    total: rows.rows[0]?.total ?? 0,
    page: input.page,
    pageSize: input.pageSize,
    totals: { skus: a.skus, units: a.units, held: a.held, valueAtCostPaise: Number(a.value), uncosted: a.uncosted, low: a.low, out: a.out },
    counts: { all: a.all, in: a.in, low: a.low, out: a.out },
  };
}

const stock = os.admin.inventory.stock.use(INV).handler(({ input, context }) => loadStock(context.db, input));

const variantOptions = os.admin.inventory.variantOptions.use(INV).handler(async ({ input, context }) => {
  const like = input.q ? likeOf(input.q) : null;
  const ids = input.ids?.length ? input.ids : null;
  const r = await context.db.execute<{
    variant_id: string; title: string; options: Record<string, string>; sku: string; image_key: string | null; on_hand: number; available: number;
    cost_paise: string | null; by_location: { locationId: string; onHand: number }[] | null;
  }>(sql`
    select v.id as variant_id, p.title, v.options, v.sku, ${IMAGE} as image_key, coalesce(i.on_hand, 0)::int as on_hand,
      greatest(coalesce(i.on_hand, 0) - coalesce(i.reserved, 0), 0)::int as available, v.cost_paise,
      (select json_agg(json_build_object('locationId', sl.location_id, 'onHand', sl.on_hand)) from stock_levels sl where sl.variant_id = v.id) as by_location
    from ${OWN_VARIANTS} left join inventory i on i.variant_id = v.id
    where v.deleted_at is null and v.is_active
      ${ids ? sql`and v.id = any(${`{${ids.join(",")}}`}::uuid[])` : like ? sql`and (p.title ilike ${like} or v.sku ilike ${like} or p.brand ilike ${like})` : sql``}
    order by lower(p.title), v.sort limit ${ids ? 200 : 20}`);
  return r.rows.map((x) => ({
    variantId: x.variant_id,
    title: x.title,
    variantLabel: variantLabel(x.options),
    sku: x.sku,
    imageKey: x.image_key,
    onHand: x.on_hand,
    available: x.available,
    costPaise: x.cost_paise === null ? null : Number(x.cost_paise),
    byLocation: x.by_location ?? [],
  }));
});

const lowStockSummary = os.admin.inventory.lowStockSummary
  .use(requireStaff(["inventory.manage", "catalog.manage"]))
  .handler(async ({ context }) => {
    const r = await context.db.execute<{
      variant_id: string; product_id: string; title: string; options: Record<string, string>; available: number; low_at: number; image_key: string | null;
      low: number; out: number;
    }>(sql`
      with s as (${STOCK_BASE} and p.status = 'active')
      select s.*, (select count(*) from s x where x.available > 0 and x.available <= x.low_at)::int as low,
        (select count(*) from s x where x.available = 0)::int as out
      from s where available <= low_at order by available, lower(title) limit 5`);
    const first = r.rows[0];
    return {
      low: first?.low ?? 0,
      out: first?.out ?? 0,
      items: r.rows.map((x) => ({
        variantId: x.variant_id,
        productId: x.product_id,
        title: x.title,
        variantLabel: variantLabel(x.options),
        available: x.available,
        lowStockAt: x.low_at,
        imageKey: x.image_key,
      })),
      href: "/inventory?filter=low",
    };
  });

// Suppliers --------------------------------------------------------------------------------------------------------

type SupplierDb = {
  id: string; name: string; phone: string | null; email: string | null; address: string | null; gstin: string | null; supplies: string | null;
  notes: string | null; archived_at: Date | null; receipts: number; bought: string; last_at: Date | null; created_at: Date; total?: number;
};
const SUPPLIER_SELECT = sql`
  select s.*, (select count(*)::int from stock_receipts r where r.supplier_id = s.id and r.status = 'posted') as receipts,
    (select coalesce(sum(r.total_cost_paise), 0) from stock_receipts r where r.supplier_id = s.id and r.status = 'posted') as bought,
    (select max(r.posted_at) from stock_receipts r where r.supplier_id = s.id and r.status = 'posted') as last_at
  from suppliers s`;
const toSupplier = (s: SupplierDb): Supplier => ({
  id: s.id,
  name: s.name,
  phone: s.phone,
  email: s.email,
  address: s.address,
  gstin: s.gstin,
  supplies: s.supplies,
  notes: s.notes,
  archived: s.archived_at !== null,
  receipts: s.receipts,
  totalBoughtPaise: Number(s.bought),
  lastReceivedAt: iso(s.last_at),
  createdAt: iso(s.created_at)!,
});
async function oneSupplier(db: Exec, id: string) {
  const r = await db.execute<SupplierDb>(sql`${SUPPLIER_SELECT} where s.id = ${id}`);
  if (!r.rows[0]) throw notFound("Supplier");
  return toSupplier(r.rows[0]);
}

const suppliers = os.admin.inventory.suppliers.use(INV).handler(async ({ input, context }) => {
  const like = input.q ? likeOf(input.q) : null;
  const [rows, archived] = await Promise.all([
    context.db.execute<SupplierDb>(sql`
      with x as (${SUPPLIER_SELECT}) select *, count(*) over ()::int as total from x
      where ${input.archived ? sql`archived_at is not null` : sql`archived_at is null`}
        ${like ? sql`and (name ilike ${like} or supplies ilike ${like} or phone ilike ${like} or gstin ilike ${like})` : sql``}
      order by lower(name) limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    context.db.execute<{ n: number }>(sql`select count(*)::int as n from suppliers where archived_at is not null`),
  ]);
  return {
    items: rows.rows.map(toSupplier),
    total: rows.rows[0]?.total ?? 0,
    page: input.page,
    pageSize: input.pageSize,
    archivedCount: archived.rows[0]!.n,
  };
});

const supplier = os.admin.inventory.supplier.use(INV).handler(async ({ input, context }) => {
  const s = await oneSupplier(context.db, input.id);
  const recent = await loadReceipts(context.db, sql`r.supplier_id = ${input.id}`, 10, 0);
  return { ...s, recent: recent.items };
});

const saveSupplier = os.admin.inventory.saveSupplier.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const before = input.id ? await oneSupplier(tx, input.id) : null;
    const v = {
      name: input.name,
      phone: input.phone || null,
      email: input.email || null,
      address: input.address || null,
      gstin: input.gstin || null,
      supplies: input.supplies || null,
      notes: input.notes || null,
    };
    let id = input.id;
    if (id) {
      await tx.execute(sql`
        update suppliers set name = ${v.name}, phone = ${v.phone}, email = ${v.email}, address = ${v.address}, gstin = ${v.gstin},
          supplies = ${v.supplies}, notes = ${v.notes}, updated_at = now() where id = ${id}`);
    } else {
      const dup = await tx.execute(sql`select 1 from suppliers where lower(name) = lower(${v.name}) and archived_at is null limit 1`);
      if (dup.rows[0]) throw badRequest("A supplier with this name already exists. Open it from the list instead.");
      const r = await tx.execute<{ id: string }>(sql`
        insert into suppliers (name, phone, email, address, gstin, supplies, notes, created_by)
        values (${v.name}, ${v.phone}, ${v.email}, ${v.address}, ${v.gstin}, ${v.supplies}, ${v.notes}, ${context.user.id}) returning id`);
      id = r.rows[0]!.id;
    }
    await audit(tx, context, {
      action: before ? "inventory.supplier.update" : "inventory.supplier.create",
      entityType: "supplier",
      entityId: id!,
      before: before ? { name: before.name, phone: before.phone, email: before.email, address: before.address, gstin: before.gstin, supplies: before.supplies, notes: before.notes } : undefined,
      after: v,
    });
    return oneSupplier(tx, id!);
  });
});

const archiveSupplier = os.admin.inventory.archiveSupplier.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const s = await oneSupplier(tx, input.id);
    if (input.archived) {
      const draft = await tx.execute(sql`select 1 from stock_receipts where supplier_id = ${input.id} and status = 'draft' limit 1`);
      if (draft.rows[0]) throw badRequest("This supplier has a draft stock-in. Receive or cancel it first.");
    }
    await tx.execute(sql`
      update suppliers set archived_at = ${input.archived ? sql`now()` : null}, is_active = ${!input.archived}, updated_at = now() where id = ${input.id}`);
    await audit(tx, context, {
      action: input.archived ? "inventory.supplier.archive" : "inventory.supplier.restore",
      entityType: "supplier",
      entityId: input.id,
      before: { archived: s.archived },
      after: { archived: input.archived },
    });
    return oneSupplier(tx, input.id);
  });
});

// Stock in ---------------------------------------------------------------------------------------------------------

type ReceiptDb = {
  id: string; receipt_no: string; status: "draft" | "posted" | "cancelled"; supplier_id: string | null; supplier_name: string | null;
  location_id: string; location_name: string; bill_no: string | null; bill_date: string | null; note: string | null; item_count: number; units: number;
  total_cost_paise: string; created_by: string | null; posted_by: string | null; posted_at: Date | null; created_at: Date; total?: number;
};
const RECEIPT_SELECT = sql`
  select r.id, r.receipt_no, r.status, r.supplier_id, s.name as supplier_name, r.location_id, l.name as location_name, r.bill_no,
    to_char(r.bill_date, 'YYYY-MM-DD') as bill_date, r.note,
    (select count(*)::int from stock_receipt_items x where x.receipt_id = r.id) as item_count,
    (select coalesce(sum(x.qty), 0)::int from stock_receipt_items x where x.receipt_id = r.id) as units,
    (select coalesce(sum(x.qty * x.unit_cost_paise), 0) from stock_receipt_items x where x.receipt_id = r.id) as total_cost_paise,
    cu.name as created_by, pu.name as posted_by, r.posted_at, r.created_at
  from stock_receipts r join stock_locations l on l.id = r.location_id left join suppliers s on s.id = r.supplier_id
  left join users cu on cu.id = r.created_by left join users pu on pu.id = r.posted_by`;
const toReceiptRow = (r: ReceiptDb): ReceiptRow => ({
  id: r.id,
  receiptNo: r.receipt_no,
  status: r.status,
  supplierId: r.supplier_id,
  supplierName: r.supplier_name,
  locationName: r.location_name,
  billNo: r.bill_no,
  billDate: r.bill_date,
  itemCount: r.item_count,
  units: r.units,
  totalCostPaise: Number(r.total_cost_paise),
  createdBy: r.created_by,
  postedAt: iso(r.posted_at),
  createdAt: iso(r.created_at)!,
});

async function loadReceipts(db: Exec, where: SQL, limit: number, offset: number) {
  const r = await db.execute<ReceiptDb>(sql`
    with x as (${RECEIPT_SELECT}) select x.*, count(*) over ()::int as total from x join stock_receipts r on r.id = x.id where ${where}
    order by x.created_at desc limit ${limit} offset ${offset}`);
  return { items: r.rows.map(toReceiptRow), total: r.rows[0]?.total ?? 0 };
}

async function loadReceipt(db: Exec, id: string): Promise<ReceiptDetail> {
  const r = await db.execute<ReceiptDb>(sql`${RECEIPT_SELECT} where r.id = ${id}`);
  const x = r.rows[0];
  if (!x) throw notFound("Stock-in");
  const items = await db.execute<{
    variant_id: string; title: string; options: Record<string, string>; sku: string; image_key: string | null; qty: number; unit_cost_paise: string;
  }>(sql`
    select it.variant_id, p.title, v.options, v.sku, ${IMAGE} as image_key, it.qty, it.unit_cost_paise
    from stock_receipt_items it join product_variants v on v.id = it.variant_id join products p on p.id = v.product_id
    where it.receipt_id = ${id} order by lower(p.title), v.sort`);
  return {
    ...toReceiptRow(x),
    locationId: x.location_id,
    note: x.note,
    postedBy: x.posted_by,
    items: items.rows.map((i) => ({
      variantId: i.variant_id,
      title: i.title,
      variantLabel: variantLabel(i.options),
      sku: i.sku,
      imageKey: i.image_key,
      qty: i.qty,
      unitCostPaise: Number(i.unit_cost_paise),
      lineCostPaise: i.qty * Number(i.unit_cost_paise),
    })),
  };
}

const receipts = os.admin.inventory.receipts.use(INV).handler(async ({ input, context }) => {
  const like = input.q ? likeOf(input.q) : null;
  const where = sql`true
    ${input.status ? sql`and r.status = ${input.status}` : sql``}
    ${input.supplierId ? sql`and r.supplier_id = ${input.supplierId}` : sql``}
    ${input.from ? sql`and coalesce(r.bill_date, r.created_at::date) >= ${input.from}::date` : sql``}
    ${input.to ? sql`and coalesce(r.bill_date, r.created_at::date) <= ${input.to}::date` : sql``}
    ${like ? sql`and (r.receipt_no ilike ${like} or r.bill_no ilike ${like} or x.supplier_name ilike ${like})` : sql``}`;
  const out = await loadReceipts(context.db, where, input.pageSize, (input.page - 1) * input.pageSize);
  return { ...out, page: input.page, pageSize: input.pageSize };
});

const receipt = os.admin.inventory.receipt.use(INV).handler(({ input, context }) => loadReceipt(context.db, input.id));

async function checkReceiptInput(tx: Tx, input: ReceiptInput) {
  await assertLocation(tx, input.locationId);
  if (input.supplierId) {
    const s = await tx.execute<{ archived_at: Date | null }>(sql`select archived_at from suppliers where id = ${input.supplierId}`);
    if (!s.rows[0]) throw notFound("Supplier");
    if (s.rows[0].archived_at) throw badRequest("This supplier is archived. Restore them first, or choose another.");
  }
  await assertOwnVariants(tx, input.items.map((i) => i.variantId));
}

async function writeReceiptItems(tx: Tx, receiptId: string, input: ReceiptInput) {
  await tx.execute(sql`delete from stock_receipt_items where receipt_id = ${receiptId}`);
  for (const it of input.items)
    await tx.execute(sql`
      insert into stock_receipt_items (receipt_id, variant_id, qty, unit_cost_paise) values (${receiptId}, ${it.variantId}, ${it.qty}, ${it.unitCostPaise})`);
  const total = input.items.reduce((n, i) => n + i.qty * i.unitCostPaise, 0);
  await tx.execute(sql`update stock_receipts set total_cost_paise = ${total}, updated_at = now() where id = ${receiptId}`);
}

/** Raises stock for every line at the receipt's place, records supplier and cost, and updates the average cost. */
async function postReceiptTx(tx: Tx, actor: AdminActor, id: string) {
  const r = await tx.execute<{ status: string; receipt_no: string; supplier_id: string | null; location_id: string }>(sql`
    select status, receipt_no, supplier_id, location_id from stock_receipts where id = ${id} for update`);
  const x = r.rows[0];
  if (!x) throw notFound("Stock-in");
  if (x.status !== "draft") throw conflict(x.status === "posted" ? "This stock-in was already received." : "This stock-in was cancelled.");
  await assertLocation(tx, x.location_id);
  const items = await tx.execute<{ variant_id: string; qty: number; unit_cost_paise: string }>(sql`
    select variant_id, qty, unit_cost_paise from stock_receipt_items where receipt_id = ${id} order by variant_id`);
  if (items.rows.length === 0) throw badRequest("Add at least one item before receiving.");
  await assertOwnVariants(tx, items.rows.map((i) => i.variant_id));
  const costs: Record<string, { before: number | null; after: number }> = {};
  for (const it of items.rows) {
    const unit = Number(it.unit_cost_paise);
    const cur = await tx.execute<{ cost_paise: string | null; on_hand: number | null }>(sql`
      select v.cost_paise, i.on_hand from product_variants v left join inventory i on i.variant_id = v.id where v.id = ${it.variant_id} for update of v`);
    const before = cur.rows[0]!.cost_paise === null ? null : Number(cur.rows[0]!.cost_paise);
    const after = averageCost(before, cur.rows[0]!.on_hand ?? 0, it.qty, unit);
    costs[it.variant_id] = { before, after };
    await moveStock(tx, {
      variantId: it.variant_id,
      delta: it.qty,
      reason: "receive",
      locationId: x.location_id,
      actorId: actor.user.id,
      supplierId: x.supplier_id,
      unitCostPaise: unit,
      note: `Stock-in ${x.receipt_no}`,
      refType: "stock_receipt",
      refId: id,
    });
    await tx.execute(sql`update product_variants set cost_paise = ${after}, updated_at = now() where id = ${it.variant_id}`);
  }
  await tx.execute(sql`update stock_receipts set status = 'posted', posted_by = ${actor.user.id}, posted_at = now(), updated_at = now() where id = ${id}`);
  await audit(tx, actor, {
    action: "inventory.stock_in.receive",
    entityType: "stock_receipt",
    entityId: id,
    before: { status: "draft" },
    after: { status: "posted", receiptNo: x.receipt_no, items: items.rows.map((i) => ({ variantId: i.variant_id, qty: i.qty, unitCostPaise: Number(i.unit_cost_paise) })), costs },
  });
}

const createReceipt = os.admin.inventory.createReceipt.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    await checkReceiptInput(tx, input);
    const id = await withDocNo(tx, "SI", async (no) => {
      const r = await tx.execute<{ id: string }>(sql`
        insert into stock_receipts (receipt_no, supplier_id, location_id, bill_no, bill_date, note, created_by)
        values (${no}, ${input.supplierId}, ${input.locationId}, ${input.billNo || null}, ${input.billDate}, ${input.note || null}, ${context.user.id}) returning id`);
      return r.rows[0]!.id;
    });
    await writeReceiptItems(tx, id, input);
    await audit(tx, context, {
      action: "inventory.stock_in.create",
      entityType: "stock_receipt",
      entityId: id,
      after: { supplierId: input.supplierId, locationId: input.locationId, billNo: input.billNo, billDate: input.billDate, items: input.items },
    });
    if (input.post) await postReceiptTx(tx, context, id);
    return loadReceipt(tx, id);
  });
});

const updateReceipt = os.admin.inventory.updateReceipt.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const cur = await tx.execute<{ status: string }>(sql`select status from stock_receipts where id = ${input.id} for update`);
    if (!cur.rows[0]) throw notFound("Stock-in");
    if (cur.rows[0].status !== "draft") throw conflict("Only a draft stock-in can be changed. Record an adjustment instead.");
    const before = await loadReceipt(tx, input.id);
    await checkReceiptInput(tx, input);
    await tx.execute(sql`
      update stock_receipts set supplier_id = ${input.supplierId}, location_id = ${input.locationId}, bill_no = ${input.billNo || null},
        bill_date = ${input.billDate}, note = ${input.note || null}, updated_at = now() where id = ${input.id}`);
    await writeReceiptItems(tx, input.id, input);
    await audit(tx, context, {
      action: "inventory.stock_in.update",
      entityType: "stock_receipt",
      entityId: input.id,
      before: { supplierId: before.supplierId, locationId: before.locationId, billNo: before.billNo, items: before.items.map((i) => ({ variantId: i.variantId, qty: i.qty, unitCostPaise: i.unitCostPaise })) },
      after: { supplierId: input.supplierId, locationId: input.locationId, billNo: input.billNo, items: input.items },
    });
    if (input.post) await postReceiptTx(tx, context, input.id);
    return loadReceipt(tx, input.id);
  });
});

const postReceipt = os.admin.inventory.postReceipt.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    await postReceiptTx(tx, context, input.id);
    return loadReceipt(tx, input.id);
  });
});

const cancelReceipt = os.admin.inventory.cancelReceipt.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const cur = await tx.execute<{ status: string }>(sql`select status from stock_receipts where id = ${input.id} for update`);
    if (!cur.rows[0]) throw notFound("Stock-in");
    if (cur.rows[0].status !== "draft")
      throw conflict("A received stock-in can't be cancelled: the stock is already counted. Record an adjustment to correct it.");
    await tx.execute(sql`update stock_receipts set status = 'cancelled', note = concat_ws(' · ', note, ${`Cancelled: ${input.reason}`}::text), updated_at = now() where id = ${input.id}`);
    await audit(tx, context, { action: "inventory.stock_in.cancel", entityType: "stock_receipt", entityId: input.id, before: { status: "draft" }, after: { status: "cancelled" }, reason: input.reason });
    return loadReceipt(tx, input.id);
  });
});

// Movements (history and adjustments) ------------------------------------------------------------------------------

type MovementDb = {
  id: string; created_at: Date; variant_id: string; product_id: string; title: string; options: Record<string, string>; sku: string; reason: string;
  delta: number; location_name: string | null; supplier_name: string | null; unit_cost_paise: string | null; note: string | null; actor_name: string | null;
  ref_type: string | null; ref_id: string | null; ref_label: string | null; ref_order_id: string | null; total?: number;
};
const MOVEMENT_SELECT = sql`
  select m.id, m.created_at, m.variant_id, p.id as product_id, p.title, v.options, v.sku, m.reason, m.delta, l.name as location_name,
    s.name as supplier_name, m.unit_cost_paise, m.note, u.name as actor_name, m.ref_type, m.ref_id,
    case m.ref_type when 'stock_receipt' then (select receipt_no from stock_receipts where id = m.ref_id)
      when 'stock_transfer' then (select transfer_no from stock_transfers where id = m.ref_id)
      when 'stock_count' then (select count_no from stock_counts where id = m.ref_id)
      when 'seller_order' then (select sub_order_no from seller_orders where id = m.ref_id) end as ref_label,
    case when m.ref_type = 'seller_order' then (select order_id from seller_orders where id = m.ref_id) end as ref_order_id
  from inventory_movements m join ${OWN_VARIANTS} on v.id = m.variant_id
  left join stock_locations l on l.id = m.location_id left join suppliers s on s.id = m.supplier_id left join users u on u.id = m.actor_id`;
const REF_HREF: Record<string, (id: string, orderId: string | null) => string> = {
  stock_receipt: (id) => `/inventory/stock-in/${id}`,
  stock_transfer: (id) => `/inventory/transfers/${id}`,
  stock_count: (id) => `/inventory/counts/${id}`,
  seller_order: (_id, orderId) => `/orders/${orderId}`,
};
const toMovement = (m: MovementDb): InventoryMovement => ({
  id: m.id,
  at: iso(m.created_at)!,
  variantId: m.variant_id,
  productId: m.product_id,
  title: m.title,
  variantLabel: variantLabel(m.options),
  sku: m.sku,
  reason: m.reason,
  delta: m.delta,
  locationName: m.location_name,
  supplierName: m.supplier_name,
  unitCostPaise: m.unit_cost_paise === null ? null : Number(m.unit_cost_paise),
  note: m.note,
  actorName: m.actor_name,
  ref:
    m.ref_type && m.ref_id
      ? {
          type: m.ref_type,
          id: m.ref_id,
          label: m.ref_label ?? m.ref_type,
          href: REF_HREF[m.ref_type] && (m.ref_type !== "seller_order" || m.ref_order_id) ? REF_HREF[m.ref_type]!(m.ref_id, m.ref_order_id) : null,
        }
      : null,
});

interface HistoryFilter {
  q?: string;
  variantId?: string;
  locationId?: string;
  reason?: string;
  reasons?: readonly string[];
  from?: string;
  to?: string;
}
function historyWhere(f: HistoryFilter): SQL {
  const like = f.q ? likeOf(f.q) : null;
  return sql`true
    ${f.variantId ? sql`and m.variant_id = ${f.variantId}` : sql``}
    ${f.locationId ? sql`and m.location_id = ${f.locationId}` : sql``}
    ${f.reason ? sql`and m.reason = ${f.reason}` : sql``}
    ${f.reasons ? sql`and m.reason = any(${`{${f.reasons.join(",")}}`}::text[])` : sql``}
    ${f.from ? sql`and m.created_at >= (${f.from}::date at time zone 'Asia/Kolkata')` : sql``}
    ${f.to ? sql`and m.created_at < ((${f.to}::date + 1) at time zone 'Asia/Kolkata')` : sql``}
    ${like ? sql`and (p.title ilike ${like} or v.sku ilike ${like} or m.note ilike ${like})` : sql``}`;
}

async function loadMovements(db: Exec, where: SQL, limit: number, offset: number) {
  const r = await db.execute<MovementDb>(sql`
    ${MOVEMENT_SELECT} where ${where} order by m.created_at desc, m.id desc limit ${limit} offset ${offset}`);
  const n = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from inventory_movements m join ${OWN_VARIANTS} on v.id = m.variant_id where ${where}`);
  return { items: r.rows.map(toMovement), total: n.rows[0]!.n };
}

const historyProc = os.admin.inventory.history.use(INV).handler(async ({ input, context }) => {
  const out = await loadMovements(context.db, historyWhere(input), input.pageSize, (input.page - 1) * input.pageSize);
  return { ...out, page: input.page, pageSize: input.pageSize };
});

const ADJUST_REASONS = ["damaged", "expired", "lost", "found", "count"] as const;

const adjustments = os.admin.inventory.adjustments.use(INV).handler(async ({ input, context }) => {
  const where = historyWhere({ q: input.q, reasons: input.kind ? [input.kind] : ADJUST_REASONS });
  const out = await loadMovements(context.db, where, input.pageSize, (input.page - 1) * input.pageSize);
  return { ...out, page: input.page, pageSize: input.pageSize };
});

const adjust = os.admin.inventory.adjust.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    await assertOwnVariants(tx, [input.variantId]);
    const where = await assertLocation(tx, input.locationId);
    const here = await levelAt(tx, input.variantId, input.locationId);
    const delta =
      input.kind === "found" ? input.qty : input.kind === "count" ? input.qty - here : -input.qty;
    if (delta === 0) throw badRequest(`The records already say ${here} at ${where}. Nothing to change.`);
    const m = await moveStock(tx, {
      variantId: input.variantId,
      delta,
      reason: input.kind,
      locationId: input.locationId,
      actorId: context.user.id,
      note: input.reason,
      refType: "adjustment",
    });
    await audit(tx, context, {
      action: `inventory.adjust.${input.kind}`,
      entityType: "inventory",
      entityId: input.variantId,
      before: { locationId: input.locationId, onHandHere: here },
      after: { locationId: input.locationId, onHandHere: here + delta, delta, onHandTotal: m.onHand },
      reason: input.reason,
    });
    const r = await tx.execute<MovementDb>(sql`${MOVEMENT_SELECT} where m.id = ${m.movementId}`);
    return toMovement(r.rows[0]!);
  });
});

// Transfers --------------------------------------------------------------------------------------------------------

type TransferDb = {
  id: string; transfer_no: string; status: (typeof TRANSFER_STATUSES)[number]; from_location_id: string; to_location_id: string; from_name: string;
  to_name: string; note: string | null; item_count: number; units_sent: number; units_received: number | null; created_by: string | null;
  sent_by: string | null; received_by: string | null; created_at: Date; sent_at: Date | null; received_at: Date | null; total?: number;
};
const TRANSFER_SELECT = sql`
  select t.id, t.transfer_no, t.status, t.from_location_id, t.to_location_id, fl.name as from_name, tl.name as to_name, t.note,
    (select count(*)::int from stock_transfer_items x where x.transfer_id = t.id) as item_count,
    (select coalesce(sum(x.qty_sent), 0)::int from stock_transfer_items x where x.transfer_id = t.id) as units_sent,
    case when t.status = 'received' then (select coalesce(sum(x.qty_received), 0)::int from stock_transfer_items x where x.transfer_id = t.id) end as units_received,
    cu.name as created_by, su.name as sent_by, ru.name as received_by, t.created_at, t.sent_at, t.received_at
  from stock_transfers t join stock_locations fl on fl.id = t.from_location_id join stock_locations tl on tl.id = t.to_location_id
  left join users cu on cu.id = t.created_by left join users su on su.id = t.sent_by left join users ru on ru.id = t.received_by`;
const toTransferRow = (t: TransferDb) => ({
  id: t.id,
  transferNo: t.transfer_no,
  status: t.status,
  fromName: t.from_name,
  toName: t.to_name,
  itemCount: t.item_count,
  unitsSent: t.units_sent,
  unitsReceived: t.units_received,
  difference: t.units_received === null ? null : t.units_sent - t.units_received,
  createdBy: t.created_by,
  createdAt: iso(t.created_at)!,
  sentAt: iso(t.sent_at),
  receivedAt: iso(t.received_at),
});

async function loadTransfer(db: Exec, id: string): Promise<TransferDetail> {
  const r = await db.execute<TransferDb>(sql`${TRANSFER_SELECT} where t.id = ${id}`);
  const t = r.rows[0];
  if (!t) throw notFound("Transfer");
  const items = await db.execute<{
    variant_id: string; title: string; options: Record<string, string>; sku: string; image_key: string | null; qty_sent: number;
    qty_received: number | null; note: string | null; from_on_hand: number;
  }>(sql`
    select it.variant_id, p.title, v.options, v.sku, ${IMAGE} as image_key, it.qty_sent, it.qty_received, it.note,
      coalesce((select sl.on_hand from stock_levels sl where sl.variant_id = it.variant_id and sl.location_id = ${t.from_location_id}), 0)::int as from_on_hand
    from stock_transfer_items it join product_variants v on v.id = it.variant_id join products p on p.id = v.product_id
    where it.transfer_id = ${id} order by lower(p.title), v.sort`);
  return {
    ...toTransferRow(t),
    fromLocationId: t.from_location_id,
    toLocationId: t.to_location_id,
    note: t.note,
    sentBy: t.sent_by,
    receivedBy: t.received_by,
    items: items.rows.map((i) => ({
      variantId: i.variant_id,
      title: i.title,
      variantLabel: variantLabel(i.options),
      sku: i.sku,
      imageKey: i.image_key,
      qtySent: i.qty_sent,
      qtyReceived: i.qty_received,
      note: i.note,
      fromOnHand: i.from_on_hand,
    })),
  };
}

const transfers = os.admin.inventory.transfers.use(INV).handler(async ({ input, context }) => {
  const [rows, counts] = await Promise.all([
    context.db.execute<TransferDb>(sql`
      with x as (${TRANSFER_SELECT}) select *, count(*) over ()::int as total from x
      ${input.status ? sql`where status = ${input.status}` : sql``}
      order by created_at desc limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    context.db.execute<{ status: (typeof TRANSFER_STATUSES)[number]; n: number }>(sql`select status, count(*)::int as n from stock_transfers group by status`),
  ]);
  const c = Object.fromEntries(TRANSFER_STATUSES.map((s) => [s, 0])) as Record<(typeof TRANSFER_STATUSES)[number], number>;
  for (const r of counts.rows) c[r.status] = r.n;
  return { items: rows.rows.map(toTransferRow), total: rows.rows[0]?.total ?? 0, page: input.page, pageSize: input.pageSize, counts: c };
});

const transfer = os.admin.inventory.transfer.use(INV).handler(({ input, context }) => loadTransfer(context.db, input.id));

const createTransfer = os.admin.inventory.createTransfer.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    await assertLocation(tx, input.fromLocationId);
    await assertLocation(tx, input.toLocationId);
    await assertOwnVariants(tx, input.items.map((i) => i.variantId));
    const id = await withDocNo(tx, "TR", async (no) => {
      const r = await tx.execute<{ id: string }>(sql`
        insert into stock_transfers (transfer_no, from_location_id, to_location_id, note, created_by)
        values (${no}, ${input.fromLocationId}, ${input.toLocationId}, ${input.note || null}, ${context.user.id}) returning id`);
      return r.rows[0]!.id;
    });
    for (const it of input.items)
      await tx.execute(sql`insert into stock_transfer_items (transfer_id, variant_id, qty_sent) values (${id}, ${it.variantId}, ${it.qty})`);
    await audit(tx, context, {
      action: "inventory.transfer.create",
      entityType: "stock_transfer",
      entityId: id,
      after: { fromLocationId: input.fromLocationId, toLocationId: input.toLocationId, items: input.items },
    });
    return loadTransfer(tx, id);
  });
});

async function lockTransfer(tx: Tx, id: string) {
  const r = await tx.execute<{ status: string; transfer_no: string; from_location_id: string; to_location_id: string }>(sql`
    select status, transfer_no, from_location_id, to_location_id from stock_transfers where id = ${id} for update`);
  if (!r.rows[0]) throw notFound("Transfer");
  return r.rows[0];
}

const sendTransfer = os.admin.inventory.sendTransfer.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const t = await lockTransfer(tx, input.id);
    if (t.status !== "draft") throw conflict("This transfer was already sent. Refresh to see where it is.");
    await assertLocation(tx, t.from_location_id);
    await assertLocation(tx, t.to_location_id);
    const items = await tx.execute<{ variant_id: string; qty_sent: number }>(sql`
      select variant_id, qty_sent from stock_transfer_items where transfer_id = ${input.id} order by variant_id`);
    for (const it of items.rows)
      await moveBetween(tx, {
        variantId: it.variant_id,
        fromId: t.from_location_id,
        toId: t.to_location_id,
        qty: it.qty_sent,
        actorId: context.user.id,
        refId: input.id,
        note: `Transfer ${t.transfer_no}`,
      });
    await tx.execute(sql`update stock_transfers set status = 'sent', sent_by = ${context.user.id}, sent_at = now(), updated_at = now() where id = ${input.id}`);
    await audit(tx, context, { action: "inventory.transfer.send", entityType: "stock_transfer", entityId: input.id, before: { status: "draft" }, after: { status: "sent" } });
    return loadTransfer(tx, input.id);
  });
});

const receiveTransfer = os.admin.inventory.receiveTransfer.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const t = await lockTransfer(tx, input.id);
    if (t.status !== "sent") throw conflict(t.status === "draft" ? "Mark the transfer as sent first." : "This transfer is already closed.");
    const items = await tx.execute<{ variant_id: string; qty_sent: number }>(sql`
      select variant_id, qty_sent from stock_transfer_items where transfer_id = ${input.id} order by variant_id`);
    const given = new Map(input.items.map((i) => [i.variantId, i]));
    if (items.rows.some((i) => !given.has(i.variant_id)) || given.size !== items.rows.length)
      throw badRequest("Enter what arrived for every item on the transfer.");
    const differences: { variantId: string; sent: number; received: number }[] = [];
    for (const it of items.rows) {
      const g = given.get(it.variant_id)!;
      const diff = g.qtyReceived - it.qty_sent;
      if (diff !== 0) {
        differences.push({ variantId: it.variant_id, sent: it.qty_sent, received: g.qtyReceived });
        // Counted at the receiving place since sending: a shortfall is written off there, an extra is added there.
        await moveStock(tx, {
          variantId: it.variant_id,
          delta: diff,
          reason: diff < 0 ? "lost" : "found",
          locationId: t.to_location_id,
          actorId: context.user.id,
          note: `${diff < 0 ? "Short" : "Extra"} on transfer ${t.transfer_no}${g.note ? `: ${g.note}` : input.note ? `: ${input.note}` : ""}`,
          refType: "stock_transfer",
          refId: input.id,
        });
      }
      await tx.execute(sql`
        update stock_transfer_items set qty_received = ${g.qtyReceived}, note = ${g.note || null}
        where transfer_id = ${input.id} and variant_id = ${it.variant_id}`);
    }
    await tx.execute(sql`
      update stock_transfers set status = 'received', received_by = ${context.user.id}, received_at = now(),
        note = ${input.note ? sql`concat_ws(' · ', note, ${input.note}::text)` : sql`note`}, updated_at = now() where id = ${input.id}`);
    await audit(tx, context, {
      action: "inventory.transfer.receive",
      entityType: "stock_transfer",
      entityId: input.id,
      before: { status: "sent" },
      after: { status: "received", differences },
      reason: input.note || null,
    });
    return loadTransfer(tx, input.id);
  });
});

const cancelTransfer = os.admin.inventory.cancelTransfer.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const t = await lockTransfer(tx, input.id);
    if (t.status !== "draft" && t.status !== "sent") throw conflict("A received transfer can't be cancelled. Make a new transfer back instead.");
    if (t.status === "sent") {
      // Nothing arrived: the units go back to where they came from.
      const items = await tx.execute<{ variant_id: string; qty_sent: number }>(sql`
        select variant_id, qty_sent from stock_transfer_items where transfer_id = ${input.id} order by variant_id`);
      for (const it of items.rows)
        await moveBetween(tx, {
          variantId: it.variant_id,
          fromId: t.to_location_id,
          toId: t.from_location_id,
          qty: it.qty_sent,
          actorId: context.user.id,
          refId: input.id,
          note: `Transfer ${t.transfer_no} cancelled: ${input.reason}`,
        });
    }
    await tx.execute(sql`update stock_transfers set status = 'cancelled', note = concat_ws(' · ', note, ${`Cancelled: ${input.reason}`}::text), updated_at = now() where id = ${input.id}`);
    await audit(tx, context, { action: "inventory.transfer.cancel", entityType: "stock_transfer", entityId: input.id, before: { status: t.status }, after: { status: "cancelled" }, reason: input.reason });
    return loadTransfer(tx, input.id);
  });
});

// Stock counts -----------------------------------------------------------------------------------------------------

type CountDb = {
  id: string; count_no: string; status: "open" | "review" | "posted" | "cancelled"; location_id: string; location_name: string; note: string | null;
  items: number; counted: number; differences: number; started_by: string | null; posted_by: string | null; created_at: Date; posted_at: Date | null;
  total?: number;
};
const COUNT_SELECT = sql`
  select c.id, c.count_no, c.status, c.location_id, l.name as location_name, c.note,
    (select count(*)::int from stock_count_items x where x.count_id = c.id) as items,
    (select count(*)::int from stock_count_items x where x.count_id = c.id and x.counted_qty is not null) as counted,
    (select count(*)::int from stock_count_items x where x.count_id = c.id and x.counted_qty is not null and x.counted_qty <>
      case when c.status = 'posted' then x.expected_qty else coalesce((select sl.on_hand from stock_levels sl where sl.variant_id = x.variant_id and sl.location_id = c.location_id), 0) end) as differences,
    su.name as started_by, pu.name as posted_by, c.created_at, c.posted_at
  from stock_counts c join stock_locations l on l.id = c.location_id left join users su on su.id = c.started_by left join users pu on pu.id = c.posted_by`;
const toCountRow = (c: CountDb) => ({
  id: c.id,
  countNo: c.count_no,
  status: c.status,
  locationName: c.location_name,
  items: c.items,
  counted: c.counted,
  differences: c.differences,
  startedBy: c.started_by,
  createdAt: iso(c.created_at)!,
  postedAt: iso(c.posted_at),
});

async function loadCount(db: Exec, id: string): Promise<CountDetail> {
  const r = await db.execute<CountDb>(sql`${COUNT_SELECT} where c.id = ${id}`);
  const c = r.rows[0];
  if (!c) throw notFound("Stock count");
  const lines = await db.execute<{
    variant_id: string; title: string; options: Record<string, string>; sku: string; image_key: string | null; expected_qty: number;
    current_qty: number; counted_qty: number | null; cost_paise: string | null; counted_by: string | null;
  }>(sql`
    select x.variant_id, p.title, v.options, v.sku, ${IMAGE} as image_key, x.expected_qty,
      coalesce((select sl.on_hand from stock_levels sl where sl.variant_id = x.variant_id and sl.location_id = ${c.location_id}), 0)::int as current_qty,
      x.counted_qty, v.cost_paise, u.name as counted_by
    from stock_count_items x join product_variants v on v.id = x.variant_id join products p on p.id = v.product_id left join users u on u.id = x.counted_by
    where x.count_id = ${id} order by lower(p.title), v.sort`);
  const posted = c.status === "posted";
  return {
    ...toCountRow(c),
    locationId: c.location_id,
    note: c.note,
    postedBy: c.posted_by,
    lines: lines.rows.map((l) => {
      // Once posted, the difference shown is what was posted (expected_qty then holds the figure at posting).
      const base = posted ? l.expected_qty : l.current_qty;
      return {
        variantId: l.variant_id,
        title: l.title,
        variantLabel: variantLabel(l.options),
        sku: l.sku,
        imageKey: l.image_key,
        expectedQty: l.expected_qty,
        currentQty: l.current_qty,
        countedQty: l.counted_qty,
        difference: l.counted_qty === null ? null : l.counted_qty - base,
        costPaise: l.cost_paise === null ? null : Number(l.cost_paise),
        countedBy: l.counted_by,
      };
    }),
  };
}

const counts = os.admin.inventory.counts.use(INV).handler(async ({ input, context }) => {
  const r = await context.db.execute<CountDb>(sql`
    with x as (${COUNT_SELECT}) select *, count(*) over ()::int as total from x ${input.status ? sql`where status = ${input.status}` : sql``}
    order by created_at desc limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`);
  return { items: r.rows.map(toCountRow), total: r.rows[0]?.total ?? 0, page: input.page, pageSize: input.pageSize };
});

const count = os.admin.inventory.count.use(INV).handler(({ input, context }) => loadCount(context.db, input.id));

const startCount = os.admin.inventory.startCount.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    await assertLocation(tx, input.locationId);
    const open = await tx.execute<{ count_no: string }>(sql`
      select count_no from stock_counts where location_id = ${input.locationId} and status in ('open','review') limit 1`);
    if (open.rows[0]) throw badRequest(`Count ${open.rows[0].count_no} is still open for this place. Finish or cancel it first.`);
    const id = await withDocNo(tx, "SC", async (no) => {
      const r = await tx.execute<{ id: string }>(sql`
        insert into stock_counts (count_no, location_id, note, started_by) values (${no}, ${input.locationId}, ${input.note || null}, ${context.user.id}) returning id`);
      return r.rows[0]!.id;
    });
    const added = await tx.execute(sql`
      insert into stock_count_items (count_id, variant_id, expected_qty)
      select ${id}, v.id, coalesce(sl.on_hand, 0) from ${OWN_VARIANTS}
      left join stock_levels sl on sl.variant_id = v.id and sl.location_id = ${input.locationId}
      where v.deleted_at is null and (v.is_active or coalesce(sl.on_hand, 0) > 0) ${input.onlyWithStock ? sql`and coalesce(sl.on_hand, 0) > 0` : sql``}
      returning variant_id`);
    if (added.rows.length === 0) throw badRequest("There is nothing to count at this place yet.");
    await audit(tx, context, { action: "inventory.count.start", entityType: "stock_count", entityId: id, after: { locationId: input.locationId, items: added.rows.length } });
    return loadCount(tx, id);
  });
});

async function lockCount(tx: Tx, id: string) {
  const r = await tx.execute<{ status: string; count_no: string; location_id: string }>(sql`
    select status, count_no, location_id from stock_counts where id = ${id} for update`);
  if (!r.rows[0]) throw notFound("Stock count");
  return r.rows[0];
}

const saveCount = os.admin.inventory.saveCount.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const c = await lockCount(tx, input.id);
    if (c.status !== "open") throw conflict(c.status === "review" ? "This count is in review. Go back to counting to change numbers." : "This count is closed.");
    let changed = 0;
    for (const l of input.lines) {
      const r = await tx.execute(sql`
        update stock_count_items set counted_qty = ${l.countedQty},
          counted_by = ${l.countedQty === null ? null : context.user.id}, counted_at = ${l.countedQty === null ? null : sql`now()`}
        where count_id = ${input.id} and variant_id = ${l.variantId} and counted_qty is distinct from ${l.countedQty} returning variant_id`);
      changed += r.rows.length;
    }
    if (changed > 0)
      await audit(tx, context, { action: "inventory.count.save", entityType: "stock_count", entityId: input.id, after: { lines: input.lines.length, changed } });
    return loadCount(tx, input.id);
  });
});

const reviewCount = os.admin.inventory.reviewCount.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const c = await lockCount(tx, input.id);
    if (c.status !== "open") throw conflict("This count isn't being counted any more. Refresh to see where it is.");
    const n = await tx.execute<{ n: number }>(sql`select count(*)::int as n from stock_count_items where count_id = ${input.id} and counted_qty is not null`);
    if (n.rows[0]!.n === 0) throw badRequest("Enter at least one counted quantity first.");
    await tx.execute(sql`update stock_counts set status = 'review', updated_at = now() where id = ${input.id}`);
    await audit(tx, context, { action: "inventory.count.review", entityType: "stock_count", entityId: input.id, before: { status: "open" }, after: { status: "review" } });
    return loadCount(tx, input.id);
  });
});

const reopenCount = os.admin.inventory.reopenCount.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const c = await lockCount(tx, input.id);
    if (c.status !== "review") throw conflict("Only a count in review can go back to counting.");
    await tx.execute(sql`update stock_counts set status = 'open', updated_at = now() where id = ${input.id}`);
    await audit(tx, context, { action: "inventory.count.reopen", entityType: "stock_count", entityId: input.id, before: { status: "review" }, after: { status: "open" } });
    return loadCount(tx, input.id);
  });
});

const postCount = os.admin.inventory.postCount.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const c = await lockCount(tx, input.id);
    if (c.status !== "review") throw conflict(c.status === "open" ? "Review the differences before posting." : "This count is already closed.");
    await assertLocation(tx, c.location_id);
    const lines = await tx.execute<{ variant_id: string; counted_qty: number }>(sql`
      select variant_id, counted_qty from stock_count_items where count_id = ${input.id} and counted_qty is not null order by variant_id`);
    const posted: { variantId: string; before: number; counted: number }[] = [];
    for (const l of lines.rows) {
      const here = await levelAt(tx, l.variant_id, c.location_id);
      // Keep the shelf figure at posting, so the posted count still shows what changed.
      await tx.execute(sql`update stock_count_items set expected_qty = ${here} where count_id = ${input.id} and variant_id = ${l.variant_id}`);
      const delta = l.counted_qty - here;
      if (delta === 0) continue;
      await moveStock(tx, {
        variantId: l.variant_id,
        delta,
        reason: "count",
        locationId: c.location_id,
        actorId: context.user.id,
        note: `Stock count ${c.count_no}: ${input.reason}`,
        refType: "stock_count",
        refId: input.id,
      });
      posted.push({ variantId: l.variant_id, before: here, counted: l.counted_qty });
    }
    await tx.execute(sql`update stock_counts set status = 'posted', posted_by = ${context.user.id}, posted_at = now(), updated_at = now() where id = ${input.id}`);
    await audit(tx, context, {
      action: "inventory.count.post",
      entityType: "stock_count",
      entityId: input.id,
      before: { status: "review" },
      after: { status: "posted", adjustments: posted },
      reason: input.reason,
    });
    return loadCount(tx, input.id);
  });
});

const cancelCount = os.admin.inventory.cancelCount.use(INV).handler(async ({ input, context }) => {
  return context.db.transaction(async (tx) => {
    const c = await lockCount(tx, input.id);
    if (c.status !== "open" && c.status !== "review") throw conflict("This count is already closed.");
    await tx.execute(sql`update stock_counts set status = 'cancelled', note = concat_ws(' · ', note, ${`Cancelled: ${input.reason}`}::text), updated_at = now() where id = ${input.id}`);
    await audit(tx, context, { action: "inventory.count.cancel", entityType: "stock_count", entityId: input.id, before: { status: c.status }, after: { status: "cancelled" }, reason: input.reason });
    return loadCount(tx, input.id);
  });
});

// Marketplace stock (view only) ------------------------------------------------------------------------------------

const sellerStock = os.admin.inventory.sellerStock.use(INV).handler(async ({ input, context }) => {
  const like = input.q ? likeOf(input.q) : null;
  const filter =
    input.filter === "low"
      ? sql`and greatest(i.on_hand - i.reserved, 0) between 1 and i.low_stock_at`
      : input.filter === "out"
        ? sql`and greatest(i.on_hand - i.reserved, 0) = 0`
        : sql``;
  const [rows, stores] = await Promise.all([
    context.db.execute<{
      variant_id: string; product_id: string; title: string; options: Record<string, string>; sku: string; image_key: string | null; store_name: string;
      seller_id: string; on_hand: number; held: number; available: number; low_at: number; updated_at: Date; total: number;
    }>(sql`
      select v.id as variant_id, p.id as product_id, p.title, v.options, v.sku, ${IMAGE} as image_key, st.name as store_name, se.id as seller_id,
        i.on_hand, i.reserved as held, greatest(i.on_hand - i.reserved, 0)::int as available, i.low_stock_at as low_at, i.updated_at,
        count(*) over ()::int as total
      from product_variants v join products p on p.id = v.product_id and p.deleted_at is null and p.status = 'active'
      join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id and not se.is_platform_owned
      join inventory i on i.variant_id = v.id
      where v.deleted_at is null and v.is_active ${filter}
        ${input.storeId ? sql`and st.id = ${input.storeId}` : sql``}
        ${like ? sql`and (p.title ilike ${like} or v.sku ilike ${like} or st.name ilike ${like})` : sql``}
      order by available, lower(p.title) limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`),
    context.db.execute<{ id: string; name: string }>(sql`
      select st.id, st.name from stores st join sellers se on se.id = st.seller_id where not se.is_platform_owned and st.deleted_at is null order by st.name`),
  ]);
  return {
    items: rows.rows.map((r) => ({
      variantId: r.variant_id,
      productId: r.product_id,
      title: r.title,
      variantLabel: variantLabel(r.options),
      sku: r.sku,
      imageKey: r.image_key,
      storeName: r.store_name,
      sellerId: r.seller_id,
      onHand: r.on_hand,
      held: r.held,
      available: r.available,
      stock: r.available === 0 ? ("out" as const) : r.available <= r.low_at ? ("low" as const) : ("ok" as const),
      updatedAt: iso(r.updated_at)!,
    })),
    total: rows.rows[0]?.total ?? 0,
    page: input.page,
    pageSize: input.pageSize,
    stores: stores.rows,
  };
});

// Exports ----------------------------------------------------------------------------------------------------------

const HistoryExportParams = z
  .object({
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    reason: z.string().max(20).optional(),
    locationId: z.uuid().optional(),
    q: z.string().max(80).optional(),
  })
  // The list's Export sends its URL filters (sort, page size…); anything else is ignored, not refused.
  .strip();

const REASON_LABEL: Record<string, string> = {
  receive: "Stock in",
  sale: "Sold",
  return: "Back from order",
  transfer_out: "Transfer out",
  transfer_in: "Transfer in",
  damaged: "Damaged",
  expired: "Expired",
  lost: "Lost",
  found: "Found",
  count: "Stock count",
  restock: "Opening stock",
  adjust: "Adjusted",
};

registerExport<z.infer<typeof HistoryExportParams>, InventoryMovement>("inventory_movements", {
  permission: "inventory.manage",
  title: "Stock movements",
  description: "Every change to the own store's stock: who, when, why, where, supplier and cost.",
  params: HistoryExportParams,
  period: (p) => (p.from || p.to ? `${p.from ?? "start"} to ${p.to ?? "today"}` : null),
  columns: [
    { header: "Date and time", type: "datetime", value: (m) => m.at, width: 18 },
    { header: "Product", type: "text", value: (m) => m.title, width: 34 },
    { header: "Size / colour", type: "text", value: (m) => m.variantLabel, width: 14 },
    { header: "SKU", type: "text", value: (m) => m.sku, width: 16 },
    { header: "What happened", type: "text", value: (m) => REASON_LABEL[m.reason] ?? m.reason, width: 16 },
    { header: "Change", type: "integer", value: (m) => m.delta, total: true, width: 9 },
    { header: "Place", type: "text", value: (m) => m.locationName ?? "", width: 14 },
    { header: "Supplier", type: "text", value: (m) => m.supplierName ?? "", width: 20 },
    { header: "Unit cost", type: "money", value: (m) => m.unitCostPaise, width: 11 },
    { header: "Reference", type: "text", value: (m) => m.ref?.label ?? "", width: 16 },
    { header: "Why", type: "text", value: (m) => m.note ?? "", width: 30 },
    { header: "By", type: "text", value: (m) => m.actorName ?? "System", width: 16 },
  ],
  rows: async (db, p) => (await loadMovements(db, historyWhere(p), 200_000, 0)).items,
});

const StockExportParams = z
  .object({ filter: z.enum(STOCK_FILTERS).default("all"), q: z.string().max(80).optional(), locationId: z.uuid().optional() })
  .strip();

registerExport<z.infer<typeof StockExportParams>, ReturnType<typeof toStockRow>>("inventory_stock", {
  permission: "inventory.manage",
  title: "Own store stock",
  description: "Every own-store item with on hand, held, available, cost and value at cost.",
  params: StockExportParams,
  columns: [
    { header: "Product", type: "text", value: (r) => r.title, width: 34 },
    { header: "Size / colour", type: "text", value: (r) => r.variantLabel, width: 14 },
    { header: "SKU", type: "text", value: (r) => r.sku, width: 16 },
    { header: "On hand", type: "integer", value: (r) => r.onHand, total: true, width: 9 },
    { header: "Held for orders", type: "integer", value: (r) => r.held, total: true, width: 9 },
    { header: "Available", type: "integer", value: (r) => r.available, total: true, width: 9 },
    { header: "Low at", type: "integer", value: (r) => r.lowStockAt, width: 8 },
    { header: "Cost per unit", type: "money", value: (r) => r.costPaise, width: 12 },
    { header: "Value at cost", type: "money", value: (r) => r.valueAtCostPaise, total: true, width: 14 },
    { header: "Places", type: "text", value: (r) => r.byLocation.map((l) => `${l.name}: ${l.onHand}`).join(", "), width: 26 },
  ],
  rows: async (db, p) => (await loadStock(db, { filter: p.filter, q: p.q, locationId: p.locationId, sort: "title", dir: "asc", page: 1, pageSize: 200_000 })).items,
});

export const adminInventoryRouter = {
  inventory: {
    lowStockSummary,
    locations,
    saveLocation,
    setLocationActive,
    setDefaultLocation,
    stock,
    variantOptions,
    suppliers,
    supplier,
    saveSupplier,
    archiveSupplier,
    receipts,
    receipt,
    createReceipt,
    updateReceipt,
    postReceipt,
    cancelReceipt,
    adjust,
    adjustments,
    transfers,
    transfer,
    createTransfer,
    sendTransfer,
    receiveTransfer,
    cancelTransfer,
    history: historyProc,
    counts,
    count,
    startCount,
    saveCount,
    reviewCount,
    reopenCount,
    postCount,
    cancelCount,
    sellerStock,
  },
};

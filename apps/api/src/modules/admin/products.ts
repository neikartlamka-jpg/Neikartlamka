import { sql } from "drizzle-orm";
import type {
  ADMIN_PRODUCT_QUEUES,
  AdminProductVersion,
  ProductCondition,
} from "@toumun/contracts";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import { applyProductChanges } from "../seller/product-edit";
import { audit, history, iso, num, tellSeller } from "./audit";

type Queue = (typeof ADMIN_PRODUCT_QUEUES)[number];
type Pending = Parameters<typeof applyProductChanges>[2];

const QUEUE_WHERE: Record<Queue, ReturnType<typeof sql>> = {
  new: sql`p.status = 'pending_review'`,
  edits: sql`p.pending_changes is not null`,
  live: sql`p.status = 'active'`,
  rejected: sql`p.status = 'rejected'`,
  all: sql`true`,
};

const products = os.admin.products.use(requireStaff("catalog.manage")).handler(async ({ input, context }) => {
  const { db } = context;
  const like = input.q ? `%${input.q}%` : null;
  const where = sql`p.deleted_at is null and ${QUEUE_WHERE[input.queue]}
    and (${like}::text is null or p.title ilike ${like} or st.name ilike ${like})`;
  const r = await db.execute<{
    id: string;
    title: string;
    slug: string;
    status: string;
    has_pending: boolean;
    image_key: string | null;
    store_name: string;
    seller_id: string;
    category_name: string;
    second_hand: boolean;
    price: string | null;
    mrp: string | null;
    on_hand: number;
    updated_at: Date;
    reject_reason: string | null;
  }>(sql`
    select p.id, p.title, p.slug, p.status, p.pending_changes is not null as has_pending,
      (select m.storage_key from media m where m.owner_type = 'product' and m.owner_id = p.id order by m.sort limit 1) as image_key,
      st.name as store_name, st.seller_id, c.name as category_name,
      (c.is_second_hand or coalesce(pc.is_second_hand, false)) as second_hand,
      (select min(v.price_paise) from product_variants v where v.product_id = p.id and v.deleted_at is null) as price,
      (select min(v.mrp_paise) from product_variants v where v.product_id = p.id and v.deleted_at is null) as mrp,
      (select coalesce(sum(i.on_hand), 0)::int from inventory i join product_variants v on v.id = i.variant_id where v.product_id = p.id and v.deleted_at is null) as on_hand,
      p.updated_at, p.reject_reason
    from products p join stores st on st.id = p.store_id join categories c on c.id = p.category_id left join categories pc on pc.id = c.parent_id
    where ${where}
    order by p.updated_at ${input.queue === "new" || input.queue === "edits" ? sql`asc` : sql`desc`}
    limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`);
  const total = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from products p join stores st on st.id = p.store_id where ${where}`,
  );
  const c = await db.execute<Record<Queue, number>>(sql`
    select count(*) filter (where status = 'pending_review')::int as new, count(*) filter (where pending_changes is not null)::int as edits,
      count(*) filter (where status = 'active')::int as live, count(*) filter (where status = 'rejected')::int as rejected, count(*)::int as all
    from products where deleted_at is null`);
  return {
    items: r.rows.map((p) => ({
      id: p.id,
      title: p.title,
      slug: p.slug,
      status: p.status,
      hasPendingChanges: p.has_pending,
      imageKey: p.image_key,
      storeName: p.store_name,
      sellerId: p.seller_id,
      categoryName: p.category_name,
      isSecondHand: p.second_hand,
      pricePaise: p.price === null ? null : num(p.price),
      mrpPaise: p.mrp === null ? null : num(p.mrp),
      onHand: p.on_hand,
      updatedAt: iso(p.updated_at),
      rejectReason: p.reject_reason,
    })),
    total: total.rows[0]!.n,
    page: input.page,
    pageSize: input.pageSize,
    counts: c.rows[0]!,
  };
});

const product = os.admin.product.use(requireStaff("catalog.manage")).handler(async ({ input, context }) => {
  const { db } = context;
  const r = await db.execute<{
    id: string;
    slug: string;
    status: string;
    reject_reason: string | null;
    created_at: Date;
    updated_at: Date;
    title: string;
    description: string;
    brand: string | null;
    hsn_code: string | null;
    gst_rate_bps: number;
    category_name: string;
    second_hand: boolean;
    condition: ProductCondition | null;
    condition_note: string | null;
    price_when_new_paise: string | null;
    has_bill_and_box: boolean;
    used_age: string | null;
    warranty_left: string | null;
    imei: string | null;
    ownership_declared: boolean;
    attrs: Record<string, string | number | boolean> | null;
    legal: Record<string, string> | null;
    country_of_origin: string;
    pending_changes: Pending | null;
    image_keys: string[];
    store_id: string;
    store_name: string;
    store_slug: string;
    seller_id: string;
    seller_status: string;
    sold_count: number;
    rating_avg: string;
    rating_count: number;
  }>(sql`
    select p.id, p.slug, p.status, p.reject_reason, p.created_at, p.updated_at, p.title, p.description, p.brand, p.hsn_code, p.gst_rate_bps,
      c.name as category_name, (c.is_second_hand or coalesce(pc.is_second_hand, false)) as second_hand,
      p.condition, p.condition_note, p.price_when_new_paise, p.has_bill_and_box, p.pending_changes,
      p.used_age, p.warranty_left, p.imei, p.ownership_declared, p.attrs, p.legal, p.country_of_origin,
      coalesce((select array_agg(m.storage_key order by m.sort) from media m where m.owner_type = 'product' and m.owner_id = p.id), '{}') as image_keys,
      st.id as store_id, st.name as store_name, st.slug as store_slug, st.seller_id, se.status as seller_status,
      p.sold_count, p.rating_avg, p.rating_count
    from products p join categories c on c.id = p.category_id left join categories pc on pc.id = c.parent_id
    join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id
    where p.id = ${input.id} and p.deleted_at is null`);
  const p = r.rows[0];
  if (!p) throw notFound("Product");
  const currentSpecs = Object.entries(p.attrs ?? {}).map(([key, value]) => ({ key, value: String(value) }));
  let pending: AdminProductVersion | null = null;
  if (p.pending_changes) {
    const ch = p.pending_changes;
    const cat = await db.execute<{ name: string }>(
      sql`select name from categories where id = ${ch.categoryId}`,
    );
    pending = {
      title: ch.title,
      description: ch.description ?? "",
      categoryName: cat.rows[0]?.name ?? "Unknown category",
      imageKeys: ch.imageKeys,
      secondHand: ch.secondHand
        ? {
            condition: ch.secondHand.condition,
            conditionNote: ch.secondHand.conditionNote,
            priceWhenNewPaise: ch.secondHand.priceWhenNewPaise ?? null,
            hasBillAndBox: ch.secondHand.hasBillAndBox,
            usedAge: ch.secondHand.usedAge ?? "",
            warrantyLeft: ch.secondHand.warrantyLeft ?? "",
            imei: ch.secondHand.imei ?? "",
            ownershipDeclared: Boolean(ch.secondHand.ownershipDeclared),
          }
        : null,
      // A change sent before specifications existed keeps the current ones.
      specs: ch.specs ?? currentSpecs,
      legal: ch.legal ? Object.fromEntries(Object.entries(ch.legal).filter(([, x]) => x)) : (p.legal ?? {}),
      countryOfOrigin: ch.countryOfOrigin ?? p.country_of_origin,
    };
  }
  const v = await db.execute<{
    id: string;
    options: Record<string, string>;
    sku: string;
    price_paise: string;
    mrp_paise: string;
    on_hand: number | null;
    is_active: boolean;
  }>(sql`
    select v.id, v.options, v.sku, v.price_paise, v.mrp_paise, i.on_hand, v.is_active from product_variants v left join inventory i on i.variant_id = v.id
    where v.product_id = ${p.id} and v.deleted_at is null order by v.sort, v.price_paise`);
  return {
    id: p.id,
    slug: p.slug,
    status: p.status,
    rejectReason: p.reject_reason,
    createdAt: iso(p.created_at),
    updatedAt: iso(p.updated_at),
    store: {
      id: p.store_id,
      name: p.store_name,
      slug: p.store_slug,
      sellerId: p.seller_id,
      sellerStatus: p.seller_status,
    },
    brand: p.brand,
    hsnCode: p.hsn_code,
    gstRateBps: p.gst_rate_bps,
    isSecondHand: p.second_hand,
    current: {
      title: p.title,
      description: p.description,
      categoryName: p.category_name,
      imageKeys: p.image_keys,
      secondHand: p.condition
        ? {
            condition: p.condition,
            conditionNote: p.condition_note ?? "",
            priceWhenNewPaise: p.price_when_new_paise === null ? null : num(p.price_when_new_paise),
            hasBillAndBox: p.has_bill_and_box,
            usedAge: p.used_age ?? "",
            warrantyLeft: p.warranty_left ?? "",
            imei: p.imei ?? "",
            ownershipDeclared: p.ownership_declared,
          }
        : null,
      specs: currentSpecs,
      legal: p.legal ?? {},
      countryOfOrigin: p.country_of_origin,
    },
    pending,
    variants: v.rows.map((x) => ({
      id: x.id,
      label: Object.values(x.options ?? {}).join(" / ") || "Standard",
      sku: x.sku,
      pricePaise: num(x.price_paise),
      mrpPaise: num(x.mrp_paise),
      onHand: x.on_hand ?? 0,
      isActive: x.is_active,
    })),
    stats: {
      soldCount: p.sold_count,
      ratingAvg: Number(p.rating_avg),
      ratingCount: p.rating_count,
    },
    history: await history(db, "product", p.id),
  };
});

/**
 * Approves or rejects what is waiting on a product: a new listing (pending_review) or a change
 * to a live one (pending_changes, applied with the seller module's own applyProductChanges).
 */
const productDecision = os.admin.productDecision
  .use(requireStaff("catalog.manage"))
  .handler(async ({ input, context }) => {
    if (input.decision === "reject" && !input.reason)
      throw badRequest("Write the reason. The seller sees it and can fix the listing.");
    return context.db.transaction(async (tx) => {
      const r = await tx.execute<{
        status: string;
        pending_changes: Pending | null;
        title: string;
        seller_id: string;
      }>(sql`
      select p.status, p.pending_changes, p.title, st.seller_id from products p join stores st on st.id = p.store_id
      where p.id = ${input.id} and p.deleted_at is null for update of p`);
      const p = r.rows[0];
      if (!p) throw notFound("Product");
      const approve = input.decision === "approve";
      let kind: "new" | "edit";
      if (p.status === "pending_review") {
        kind = "new";
        await tx.execute(sql`
        update products set status = ${approve ? "active" : "rejected"}, reject_reason = ${approve ? null : input.reason!}, updated_at = now() where id = ${input.id}`);
      } else if (p.pending_changes) {
        kind = "edit";
        if (approve) {
          await applyProductChanges(tx, input.id, p.pending_changes);
          await tx.execute(sql`update products set reject_reason = null where id = ${input.id}`);
        } else {
          await tx.execute(
            sql`update products set pending_changes = null, reject_reason = ${input.reason!}, updated_at = now() where id = ${input.id}`,
          );
        }
      } else {
        throw conflict(
          "Nothing is waiting for approval on this product. Refresh to see the latest.",
        );
      }
      await audit(tx, context, {
        action: `product.${kind}.${input.decision}`,
        entityType: "product",
        entityId: input.id,
        before: kind === "edit" ? { title: p.title, status: p.status } : { status: p.status },
        after: kind === "edit" && approve ? p.pending_changes : undefined,
        reason: input.reason ?? null,
      });
      const what = kind === "new" ? `“${p.title}”` : `your changes to “${p.title}”`;
      await tellSeller(
        tx,
        p.seller_id,
        approve
          ? kind === "new"
            ? "Product approved"
            : "Changes approved"
          : kind === "new"
            ? "Product not approved"
            : "Changes not approved",
        approve
          ? `NEIKart approved ${what}. It is live in your shop.`
          : `NEIKart didn't approve ${what}: ${input.reason}`,
        `/products/${input.id}`,
      );
      const after = await tx.execute<{ status: string; pending: boolean }>(
        sql`select status, pending_changes is not null as pending from products where id = ${input.id}`,
      );
      return { status: after.rows[0]!.status, hasPendingChanges: after.rows[0]!.pending };
    });
  });

export const productsRouter = { products, product, productDecision };

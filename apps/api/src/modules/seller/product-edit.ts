import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import {
  isPhoneCategory,
  isValidImei,
  type LegalInput,
  type ProductDetailsInput,
  type SpecInput,
  type VariantInput,
} from "@toumun/contracts";
import { slugify } from "@toumun/utils/text";
import type { Db } from "../../db";
import { setProductBrand } from "../../lib/brands";
import { badRequest, notFound, os, sellerCan } from "../../orpc";
import { alertProductPending } from "../../lib/admin-alerts";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** What a pending change stores (and what older pending changes may lack: specs, legal, countryOfOrigin, brand). */
type Changes = Omit<ProductDetailsInput, "id" | "submit" | "madeToOrderDays"> & { uploadedBy: string };
type SecondHand = NonNullable<ProductDetailsInput["secondHand"]>;

/** Details of a listing that was approved once: changing them needs approval again (phase1plan.md 9.10 rule 3). */
const APPROVED_ONCE = new Set(["active", "archived"]);
/** Listings the seller may still change freely and send (again) for approval. */
const UNSENT = new Set(["draft", "rejected"]);

type CategoryInfo = {
  default_hsn: string | null;
  default_gst_rate_bps: number;
  second_hand: boolean;
  requires_legal: boolean;
  is_phone: boolean;
};

export async function checkCategory(
  tx: Tx,
  categoryId: string,
  secondHand: boolean,
): Promise<CategoryInfo> {
  const r = await tx.execute<
    Omit<CategoryInfo, "is_phone"> & { name: string; parent: string | null }
  >(sql`
    select c.default_hsn, c.default_gst_rate_bps, (c.is_second_hand or coalesce(p.is_second_hand, false)) as second_hand,
      (c.requires_legal_metrology or coalesce(p.requires_legal_metrology, false)) as requires_legal, c.name, p.name as parent
    from categories c left join categories p on p.id = c.parent_id where c.id = ${categoryId} and c.is_active`);
  const c = r.rows[0];
  if (!c) throw badRequest("Choose a category.");
  if (c.second_hand && !secondHand)
    throw badRequest(
      "Second-hand items need their condition, a description of any faults, and your ownership confirmation.",
    );
  if (!c.second_hand && secondHand)
    throw badRequest("Only items in a Second hand category can be listed as used.");
  return { ...c, is_phone: isPhoneCategory(c.name, c.parent ?? "") };
}

/** The rules the form can't check alone: Legal Metrology by category, the IMEI for used phones (phase1plan.md 9.11). */
export function checkRequired(cat: CategoryInfo, d: { legal?: LegalInput; secondHand?: SecondHand }) {
  if (cat.requires_legal && d.legal) {
    const l = d.legal;
    if (!l.manufacturer && !l.packer && !l.importer)
      throw badRequest(
        "Packaged goods need the manufacturer, packer or importer, as printed on the pack.",
      );
    if (!l.netQuantity)
      throw badRequest("Packaged goods need the net quantity, for example 500 g or 1 litre.");
    if (!l.consumerCare)
      throw badRequest("Packaged goods need a consumer care phone number or email.");
  }
  if (d.secondHand && cat.is_phone) {
    if (!d.secondHand.imei)
      throw badRequest("Used phones need the IMEI. Dial *#06# on the phone to see it.");
    if (!isValidImei(d.secondHand.imei))
      throw badRequest("That IMEI doesn't look right. Check the 15 digits again.");
  }
}

/** Every photo must already belong to this product, or be a fresh upload by this person. */
export async function checkImages(tx: Tx, productId: string | null, userId: string, keys: string[]) {
  const r = await tx.execute<{ n: number }>(sql`
    select count(distinct storage_key)::int as n from media
    where storage_key = any(${`{${keys.join(",")}}`}::text[])
      and ((owner_type = 'product' and owner_id = ${productId}) or (owner_id is null and uploaded_by = ${userId}))`);
  if (r.rows[0]!.n !== new Set(keys).size)
    throw badRequest("One of the photos didn't upload. Please add it again.");
}

export const specsToAttrs = (specs: SpecInput[]) => Object.fromEntries(specs.map((s) => [s.key, s.value]));
export const legalToJson = (legal: LegalInput) =>
  Object.fromEntries(Object.entries(legal).filter(([, v]) => v));

/** Writes the new details and photos onto the product. Used for unapproved listings, and when a pending change is approved. */
export async function applyProductChanges(tx: Tx, productId: string, ch: Changes) {
  const cat = await checkCategory(tx, ch.categoryId, Boolean(ch.secondHand));
  const used = ch.secondHand;
  await tx.execute(sql`
    update products set title = ${ch.title}, description = ${ch.description}, category_id = ${ch.categoryId},
      hsn_code = coalesce(${cat.default_hsn}, hsn_code), gst_rate_bps = ${cat.default_gst_rate_bps},
      condition = ${used?.condition ?? null}, condition_note = ${used?.conditionNote ?? null},
      price_when_new_paise = ${used?.priceWhenNewPaise ?? null}, has_bill_and_box = ${used?.hasBillAndBox ?? false},
      ownership_declared = ${Boolean(used)}, used_age = ${used?.usedAge || null}, warranty_left = ${used?.warrantyLeft || null},
      imei = ${used?.imei || null}, pending_changes = null, updated_at = now()
    where id = ${productId}`);
  // Older pending changes (sent before these fields existed) carry none of them: keep the current values.
  if (ch.specs)
    await tx.execute(
      sql`update products set attrs = ${JSON.stringify(specsToAttrs(ch.specs))}::jsonb where id = ${productId}`,
    );
  if (ch.legal)
    await tx.execute(
      sql`update products set legal = ${JSON.stringify(legalToJson(ch.legal))}::jsonb where id = ${productId}`,
    );
  if (ch.countryOfOrigin)
    await tx.execute(
      sql`update products set country_of_origin = ${ch.countryOfOrigin} where id = ${productId}`,
    );
  if (ch.brand !== undefined) await setProductBrand(tx, productId, ch.brand);
  await tx.execute(sql`
    delete from media where owner_type = 'product' and owner_id = ${productId} and storage_key <> all(${`{${ch.imageKeys.join(",")}}`}::text[])`);
  for (const [i, key] of ch.imageKeys.entries()) {
    await tx.execute(sql`
      update media set owner_type = 'product', owner_id = ${productId}, sort = ${i}, alt = ${ch.title}
      where storage_key = ${key} and ((owner_type = 'product' and owner_id = ${productId}) or (owner_id is null and uploaded_by = ${ch.uploadedBy}))`);
  }
}

// Variants -------------------------------------------------------------------------------------------------------

type VariantDb = {
  id: string;
  options: Record<string, string>;
  sku: string;
  price_paise: string;
  mrp_paise: string;
  on_hand: number | null;
  reserved: number | null;
  is_active: boolean;
};
export const toSellerVariant = (v: VariantDb) => ({
  id: v.id,
  label: Object.values(v.options ?? {}).join(" · ") || "Standard",
  size: v.options?.size ?? "",
  colour: v.options?.colour ?? "",
  sku: v.sku,
  pricePaise: Number(v.price_paise),
  mrpPaise: Number(v.mrp_paise),
  onHand: v.on_hand ?? 0,
  reserved: v.reserved ?? 0,
  isActive: v.is_active,
});
const VARIANT_COLUMNS = sql`v.id, v.options, v.sku, v.price_paise, v.mrp_paise, i.on_hand, i.reserved, v.is_active`;

export const variantOptions = (v: Pick<VariantInput, "size" | "colour">) => {
  const o: Record<string, string> = {};
  if (v.size) o.size = v.size;
  if (v.colour) o.colour = v.colour;
  return o;
};
export const newSku = () => `TB-${randomBytes(4).toString("hex").toUpperCase()}`;

/** A seller's own SKU must be unique in their shop, so stock and orders never mix two items up. */
export async function checkSkusFree(
  tx: Tx,
  storeId: string,
  skus: string[],
  exceptVariantId: string | null = null,
) {
  const own = skus.filter(Boolean);
  const lower = own.map((s) => s.toLowerCase());
  const dup = lower.find((s, i) => lower.indexOf(s) !== i);
  if (dup)
    throw badRequest(
      `SKU ${own[lower.indexOf(dup)]} is used twice. Give each size or colour its own SKU.`,
    );
  if (own.length === 0) return;
  const r = await tx.execute<{ sku: string }>(sql`
    select v.sku from product_variants v join products p on p.id = v.product_id
    where p.store_id = ${storeId} and p.deleted_at is null and v.deleted_at is null
      and lower(v.sku) = any(${`{${lower.join(",")}}`}::text[]) and v.id is distinct from ${exceptVariantId}::uuid limit 1`);
  if (r.rows[0])
    throw badRequest(
      `You already use SKU ${r.rows[0].sku} on another item. Each SKU can be used once.`,
    );
}

async function insertVariant(
  tx: Tx,
  productId: string,
  v: VariantInput,
  sort: number,
  userId: string,
) {
  const r = await tx.execute<{ id: string }>(sql`
    insert into product_variants (product_id, sku, options, mrp_paise, price_paise, sort)
    values (${productId}, ${v.sku || newSku()}, ${JSON.stringify(variantOptions(v))}::jsonb, ${v.mrpPaise}, ${v.pricePaise}, ${sort})
    returning id`);
  const id = r.rows[0]!.id;
  await tx.execute(
    sql`insert into inventory (variant_id, on_hand, reserved) values (${id}, ${v.onHand}, 0)`,
  );
  if (v.onHand > 0)
    await tx.execute(
      sql`insert into inventory_movements (variant_id, delta, reason, actor_id) values (${id}, ${v.onHand}, 'restock', ${userId})`,
    );
  await tx.execute(
    sql`insert into price_history (variant_id, mrp_paise, price_paise, changed_by) values (${id}, ${v.mrpPaise}, ${v.pricePaise}, ${userId})`,
  );
  return id;
}

const saveVariant = os.seller.saveVariant
  .use(sellerCan("catalog"))
  .handler(async ({ input, context }) => {
    const { db, storeId, user } = context;
    const v = input.variant;
    return db.transaction(async (tx) => {
      const p = await tx.execute(
        sql`select 1 from products where id = ${input.productId} and store_id = ${storeId} and deleted_at is null for update`,
      );
      if (!p.rows[0]) throw notFound("Product");
      await checkSkusFree(tx, storeId, [v.sku], input.variantId ?? null);
      const labels = variantOptions(v);
      const clash = await tx.execute(sql`
      select 1 from product_variants where product_id = ${input.productId} and deleted_at is null and options = ${JSON.stringify(labels)}::jsonb
        and id is distinct from ${input.variantId ?? null}::uuid limit 1`);
      if (clash.rows[0])
        throw badRequest("This product already has that size and colour. Change one of them.");
      let id: string;
      if (!input.variantId) {
        const n = await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from product_variants where product_id = ${input.productId}`,
        );
        id = await insertVariant(tx, input.productId, v, n.rows[0]!.n, user.id);
      } else {
        const cur = await tx.execute<VariantDb>(sql`
        select ${VARIANT_COLUMNS} from product_variants v left join inventory i on i.variant_id = v.id
        where v.id = ${input.variantId} and v.product_id = ${input.productId} and v.deleted_at is null for update of v`);
        const c = cur.rows[0];
        if (!c) throw notFound("Size or colour");
        const reserved = c.reserved ?? 0;
        if (v.onHand < reserved)
          throw badRequest(
            `${reserved} of these are in open orders. Stock can't go below ${reserved}.`,
          );
        id = c.id;
        await tx.execute(sql`
        update product_variants set options = ${JSON.stringify(labels)}::jsonb, sku = ${v.sku || c.sku}, price_paise = ${v.pricePaise},
          mrp_paise = ${v.mrpPaise}, updated_at = now() where id = ${id}`);
        if (Number(c.price_paise) !== v.pricePaise || Number(c.mrp_paise) !== v.mrpPaise)
          await tx.execute(
            sql`insert into price_history (variant_id, mrp_paise, price_paise, changed_by) values (${id}, ${v.mrpPaise}, ${v.pricePaise}, ${user.id})`,
          );
        const delta = v.onHand - (c.on_hand ?? 0);
        await tx.execute(sql`
        insert into inventory (variant_id, on_hand, reserved) values (${id}, ${v.onHand}, 0)
        on conflict (variant_id) do update set on_hand = ${v.onHand}, updated_at = now()`);
        if (delta !== 0)
          await tx.execute(
            sql`insert into inventory_movements (variant_id, delta, reason, actor_id) values (${id}, ${delta}, ${delta > 0 ? "restock" : "adjust"}, ${user.id})`,
          );
      }
      const out = await tx.execute<VariantDb>(
        sql`select ${VARIANT_COLUMNS} from product_variants v left join inventory i on i.variant_id = v.id where v.id = ${id}`,
      );
      return toSellerVariant(out.rows[0]!);
    });
  });

const removeVariant = os.seller.removeVariant
  .use(sellerCan("catalog"))
  .handler(async ({ input, context }) => {
    const { db, storeId } = context;
    return db.transaction(async (tx) => {
      const r = await tx.execute<{
        product_id: string;
        reserved: number | null;
        ordered: boolean;
      }>(sql`
      select v.product_id, i.reserved, exists (select 1 from order_items oi where oi.variant_id = v.id) as ordered
      from product_variants v join products p on p.id = v.product_id left join inventory i on i.variant_id = v.id
      where v.id = ${input.variantId} and p.store_id = ${storeId} and p.deleted_at is null and v.deleted_at is null for update of v`);
      const x = r.rows[0];
      if (!x) throw notFound("Size or colour");
      const others = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from product_variants where product_id = ${x.product_id} and deleted_at is null and is_active and id <> ${input.variantId}`);
      if (others.rows[0]!.n === 0)
        throw badRequest(
          "A product needs at least one size or colour on sale. Hide the product instead.",
        );
      if ((x.reserved ?? 0) > 0)
        throw badRequest("This one is in open orders. Remove it after they are delivered.");
      // Ordered variants stay in the records (invoices and returns point at them): they just stop selling.
      if (x.ordered) {
        await tx.execute(
          sql`update product_variants set is_active = false, updated_at = now() where id = ${input.variantId}`,
        );
        return { deleted: false };
      }
      await tx.execute(
        sql`update product_variants set deleted_at = now(), is_active = false, updated_at = now() where id = ${input.variantId}`,
      );
      return { deleted: true };
    });
  });

// Products -------------------------------------------------------------------------------------------------------

const categories = os.seller.categories.use(sellerCan("catalog")).handler(async ({ context }) => {
  const r = await context.db.execute<{
    id: string;
    name: string;
    parent: string | null;
    gst: number;
    second_hand: boolean;
    requires_legal: boolean;
    last_used: Date | null;
  }>(sql`
    select c.id, c.name, p.name as parent, c.default_gst_rate_bps as gst, (c.is_second_hand or coalesce(p.is_second_hand, false)) as second_hand,
      (c.requires_legal_metrology or coalesce(p.requires_legal_metrology, false)) as requires_legal,
      (select max(x.created_at) from products x where x.category_id = c.id and x.store_id = ${context.storeId}) as last_used
    from categories c left join categories p on p.id = c.parent_id
    where c.is_active and not exists (select 1 from categories k where k.parent_id = c.id) order by p.sort, c.sort, c.name`);
  return r.rows.map((c) => ({
    id: c.id,
    name: c.name,
    parent: c.parent ?? "",
    gstRateBps: c.gst,
    isSecondHand: c.second_hand,
    requiresLegalMetrology: c.requires_legal,
    isPhone: isPhoneCategory(c.name, c.parent ?? ""),
    lastUsedAt: c.last_used ? new Date(c.last_used).toISOString() : null,
  }));
});

const createProduct = os.seller.createProduct
  .use(sellerCan("catalog"))
  .handler(async ({ input, context }) => {
    const { db, storeId, user } = context;
    const out = await db.transaction(async (tx) => {
      const cat = await checkCategory(tx, input.categoryId, Boolean(input.secondHand));
      if (input.submit)
        checkRequired(cat, { legal: input.legal ?? emptyLegal, secondHand: input.secondHand });
      else if (input.secondHand?.imei && !isValidImei(input.secondHand.imei))
        throw badRequest("That IMEI doesn't look right. Check the 15 digits again.");
      const owned = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from media where storage_key = any(${`{${input.imageKeys.join(",")}}`}::text[]) and uploaded_by = ${user.id} and owner_id is null`);
      if (owned.rows[0]!.n !== input.imageKeys.length)
        throw badRequest("One of the photos didn't upload. Please add it again.");
      const variants: VariantInput[] = [
        {
          size: input.variantLabel,
          colour: input.colour,
          sku: input.sku,
          pricePaise: input.pricePaise,
          mrpPaise: input.mrpPaise,
          onHand: input.onHand,
        },
        ...input.moreVariants,
      ];
      const keys = variants.map((v) => JSON.stringify(variantOptions(v)));
      if (new Set(keys).size !== keys.length)
        throw badRequest("Two sizes or colours have the same name. Give each one its own.");
      await checkSkusFree(
        tx,
        storeId,
        variants.map((v) => v.sku),
      );

      const status = input.submit ? "pending_review" : "draft";
      const slug = `${slugify(input.title).slice(0, 60)}-${randomBytes(3).toString("hex")}`;
      const used = input.secondHand;
      const p = await tx.execute<{ id: string }>(sql`
      insert into products (store_id, category_id, title, slug, description, hsn_code, gst_rate_bps, status, attrs, legal, country_of_origin,
        condition, condition_note, price_when_new_paise, has_bill_and_box, ownership_declared, used_age, warranty_left, imei, made_to_order_days)
      values (${storeId}, ${input.categoryId}, ${input.title}, ${slug}, ${input.description}, ${cat.default_hsn}, ${cat.default_gst_rate_bps}, ${status},
        ${JSON.stringify(specsToAttrs(input.specs))}::jsonb, ${JSON.stringify(legalToJson(input.legal ?? emptyLegal))}::jsonb, ${input.countryOfOrigin},
        ${used?.condition ?? null}, ${used?.conditionNote ?? null}, ${used?.priceWhenNewPaise ?? null}, ${used?.hasBillAndBox ?? false}, ${Boolean(used)},
        ${used?.usedAge || null}, ${used?.warrantyLeft || null}, ${used?.imei || null}, ${input.madeToOrderDays})
      returning id`);
      const productId = p.rows[0]!.id;
      await setProductBrand(tx, productId, input.brand);
      for (const [i, v] of variants.entries()) await insertVariant(tx, productId, v, i, user.id);
      for (const [i, key] of input.imageKeys.entries()) {
        await tx.execute(
          sql`update media set owner_type = 'product', owner_id = ${productId}, sort = ${i}, alt = ${input.title} where storage_key = ${key} and uploaded_by = ${user.id}`,
        );
      }
      // Sent listings wait for the platform's approval before customers can see them (phase1plan.md 9.10); drafts wait for the seller.
      return { id: productId, slug, status };
    });
    if (out.status === "pending_review") await alertProductPending(db, out.id, "new");
    return out;
  });

export const emptyLegal: LegalInput = {
  manufacturer: "",
  packer: "",
  importer: "",
  netQuantity: "",
  mfgMonthYear: "",
  bestBefore: "",
  consumerCare: "",
};

type ProductDb = {
  id: string;
  slug: string;
  status: string;
  reject_reason: string | null;
  title: string;
  category_id: string;
  description: string | null;
  brand: string | null;
  condition: string | null;
  condition_note: string | null;
  price_when_new_paise: string | null;
  has_bill_and_box: boolean | null;
  used_age: string | null;
  warranty_left: string | null;
  imei: string | null;
  attrs: Record<string, string | number | boolean>;
  legal: Record<string, string> | null;
  country_of_origin: string;
  made_to_order_days: number | null;
  second_hand: boolean;
  pending_changes: Changes | null;
  image_keys: string[];
  ordered: boolean;
};

const product = os.seller.product.use(sellerCan("catalog")).handler(async ({ input, context }) => {
  const r = await context.db.execute<ProductDb>(sql`
    select p.id, p.slug, p.status, p.reject_reason, p.title, p.category_id, p.description, p.brand, p.condition, p.condition_note,
      p.price_when_new_paise, p.has_bill_and_box, p.used_age, p.warranty_left, p.imei, p.attrs, p.legal, p.country_of_origin, p.pending_changes, p.made_to_order_days,
      (c.is_second_hand or coalesce(pc.is_second_hand, false)) as second_hand,
      coalesce((select array_agg(m.storage_key order by m.sort) from media m where m.owner_type = 'product' and m.owner_id = p.id and m.status = 'ready'), '{}') as image_keys,
      exists (select 1 from order_items oi where oi.product_id = p.id) as ordered
    from products p join categories c on c.id = p.category_id left join categories pc on pc.id = c.parent_id
    where p.id = ${input.id} and p.store_id = ${context.storeId} and p.deleted_at is null`);
  const p = r.rows[0];
  if (!p) throw notFound("Product");
  // A change waiting for approval is what the seller last sent, so the form shows it.
  const pc = p.pending_changes;
  const sh = pc
    ? (pc.secondHand ?? null)
    : p.condition
      ? {
          condition: p.condition as SecondHand["condition"],
          conditionNote: p.condition_note ?? "",
          priceWhenNewPaise:
            p.price_when_new_paise === null ? null : Number(p.price_when_new_paise),
          hasBillAndBox: Boolean(p.has_bill_and_box),
          usedAge: p.used_age ?? "",
          warrantyLeft: p.warranty_left ?? "",
          imei: p.imei ?? "",
        }
      : null;
  const categoryId = pc?.categoryId ?? p.category_id;
  const [catR, varR] = await Promise.all([
    context.db.execute<{ name: string; parent: string | null; requires_legal: boolean }>(sql`
      select c.name, pc.name as parent, (c.requires_legal_metrology or coalesce(pc.requires_legal_metrology, false)) as requires_legal
      from categories c left join categories pc on pc.id = c.parent_id where c.id = ${categoryId}`),
    context.db.execute<VariantDb>(sql`
      select ${VARIANT_COLUMNS} from product_variants v left join inventory i on i.variant_id = v.id
      where v.product_id = ${p.id} and v.deleted_at is null order by v.sort, v.sku`),
  ]);
  const cat = catR.rows[0];
  const legal = { ...emptyLegal, ...(p.legal ?? {}) };
  return {
    id: p.id,
    slug: p.slug,
    status: p.status,
    rejectReason: p.reject_reason,
    title: pc?.title ?? p.title,
    categoryId,
    isSecondHand: pc ? Boolean(pc.secondHand) : p.second_hand,
    description: pc?.description ?? p.description ?? "",
    brand: pc?.brand ?? p.brand ?? "",
    imageKeys: pc?.imageKeys ?? p.image_keys,
    secondHand: sh
      ? {
          condition: sh.condition,
          conditionNote: sh.conditionNote,
          priceWhenNewPaise: sh.priceWhenNewPaise,
          hasBillAndBox: sh.hasBillAndBox,
          usedAge: sh.usedAge ?? "",
          warrantyLeft: sh.warrantyLeft ?? "",
          imei: sh.imei ?? "",
        }
      : null,
    pendingChanges: Boolean(pc),
    canDelete: !p.ordered,
    specs:
      pc?.specs ??
      Object.entries(p.attrs ?? {}).map(([key, value]) => ({ key, value: String(value) })),
    legal: pc?.legal ?? legal,
    countryOfOrigin: pc?.countryOfOrigin ?? p.country_of_origin,
    madeToOrderDays: p.made_to_order_days,
    requiresLegalMetrology: Boolean(cat?.requires_legal),
    isPhone: cat ? isPhoneCategory(cat.name, cat.parent ?? "") : false,
    variants: varR.rows.map(toSellerVariant),
  };
});

const updateProduct = os.seller.updateProduct
  .use(sellerCan("catalog"))
  .handler(async ({ input, context }) => {
    const { db, storeId, user } = context;
    const out = await db.transaction(async (tx) => {
      const r = await tx.execute<{ status: string }>(sql`
      select status from products where id = ${input.id} and store_id = ${storeId} and deleted_at is null for update`);
      const p = r.rows[0];
      if (!p) throw notFound("Product");
      const { id, submit, madeToOrderDays, ...rest } = input;
      const ch: Changes = { ...rest, uploadedBy: user.id };
      // The made-to-order lead time only changes the delivery promise, so it applies at once (no approval).
      if (madeToOrderDays !== undefined)
        await tx.execute(
          sql`update products set made_to_order_days = ${madeToOrderDays}, updated_at = now() where id = ${id}`,
        );
      const cat = await checkCategory(tx, ch.categoryId, Boolean(ch.secondHand));
      const draft = !submit && !APPROVED_ONCE.has(p.status);
      // Older clients send no declarations: the stored ones stay as they are, so they aren't re-checked here.
      if (!draft) checkRequired(cat, { legal: ch.legal, secondHand: ch.secondHand });
      else if (ch.secondHand?.imei && !isValidImei(ch.secondHand.imei))
        throw badRequest("That IMEI doesn't look right. Check the 15 digits again.");
      await checkImages(tx, id, user.id, ch.imageKeys);
      if (APPROVED_ONCE.has(p.status)) {
        // The approved version stays on sale until the new details are approved.
        await tx.execute(
          sql`update products set pending_changes = ${JSON.stringify(ch)}::jsonb, updated_at = now() where id = ${id}`,
        );
        return { status: p.status, pendingChanges: true };
      }
      await applyProductChanges(tx, id, ch);
      const status = draft ? "draft" : "pending_review";
      await tx.execute(
        sql`update products set status = ${status}, reject_reason = ${draft && p.status === "rejected" ? sql`reject_reason` : null} where id = ${id}`,
      );
      return { status, pendingChanges: false };
    });
    if (out.pendingChanges) await alertProductPending(db, input.id, "edit");
    else if (out.status === "pending_review") await alertProductPending(db, input.id, "new");
    return out;
  });

const submitProduct = os.seller.submitProduct
  .use(sellerCan("catalog"))
  .handler(async ({ input, context }) => {
    const { db, storeId } = context;
    const out = await db.transaction(async (tx) => {
      const r = await tx.execute<{
        status: string;
        category_id: string;
        legal: LegalInput | null;
        condition: SecondHand["condition"] | null;
        condition_note: string | null;
        imei: string | null;
        ownership_declared: boolean;
        photos: number;
        variants: number;
      }>(sql`
      select p.status, p.category_id, p.legal, p.condition, p.condition_note, p.imei, p.ownership_declared,
        (select count(*)::int from media m where m.owner_type = 'product' and m.owner_id = p.id) as photos,
        (select count(*)::int from product_variants v where v.product_id = p.id and v.deleted_at is null and v.is_active) as variants
      from products p where p.id = ${input.id} and p.store_id = ${storeId} and p.deleted_at is null for update of p`);
      const p = r.rows[0];
      if (!p) throw notFound("Product");
      if (p.status === "pending_review") return { status: p.status, sent: false };
      if (!UNSENT.has(p.status))
        throw badRequest("This product is already live. Edit it to send changes for approval.");
      const cat = await checkCategory(tx, p.category_id, Boolean(p.condition));
      const used = p.condition
        ? {
            condition: p.condition,
            conditionNote: p.condition_note ?? "",
            priceWhenNewPaise: null,
            hasBillAndBox: false,
            ownershipDeclared: true as const,
            usedAge: "",
            warrantyLeft: "",
            imei: p.imei ?? "",
          }
        : undefined;
      if (used && (used.conditionNote.length < 10 || !p.ownership_declared))
        throw badRequest("Describe the item's condition and confirm you own it before sending it.");
      checkRequired(cat, { legal: { ...emptyLegal, ...(p.legal ?? {}) }, secondHand: used });
      if (p.photos < (used ? 3 : 1))
        throw badRequest(
          used ? "Add at least 3 photos of the actual item." : "Add at least one photo.",
        );
      if (p.variants === 0) throw badRequest("Add at least one size or colour with a price.");
      await tx.execute(
        sql`update products set status = 'pending_review', reject_reason = null, updated_at = now() where id = ${input.id}`,
      );
      return { status: "pending_review", sent: true };
    });
    if (out.sent) await alertProductPending(db, input.id, "new");
    return { status: out.status };
  });

const deleteProduct = os.seller.deleteProduct
  .use(sellerCan("catalog"))
  .handler(async ({ input, context }) => {
    const { db, storeId } = context;
    // Ownership first: another shop's product is "not found", never "ordered before".
    const own = await db.execute(
      sql`select 1 from products where id = ${input.id} and store_id = ${storeId} and deleted_at is null`,
    );
    if (!own.rows[0]) throw notFound("Product");
    const ordered = await db.execute(
      sql`select 1 from order_items where product_id = ${input.id} limit 1`,
    );
    if (ordered.rows[0])
      throw badRequest(
        "This product has been ordered before, so it stays in your records. Hide it instead.",
      );
    const r = await db.execute(sql`
    update products set deleted_at = now(), status = 'archived', updated_at = now()
    where id = ${input.id} and store_id = ${storeId} and deleted_at is null returning id`);
    if (!r.rows[0]) throw notFound("Product");
    return { deleted: true };
  });

export const productEditRouter = {
  categories,
  createProduct,
  product,
  updateProduct,
  submitProduct,
  deleteProduct,
  saveVariant,
  removeVariant,
};

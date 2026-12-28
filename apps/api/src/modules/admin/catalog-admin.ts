/** Admin merchandising: brands (rename, merge) and the home page "Featured" row. Every change is audited. */
import { sql } from "drizzle-orm";
import { slugify } from "@toumun/utils/text";
import { cleanBrandName } from "../../lib/brands";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import { FEATURED_KEY, featuredIds } from "../catalog/discovery";
import { audit } from "./audit";

type BrandRow = { id: string; name: string; slug: string; n: number; created_at: Date };
const toBrand = (b: BrandRow) => ({
  id: b.id,
  name: b.name,
  slug: b.slug,
  productCount: b.n,
  createdAt: new Date(b.created_at).toISOString(),
});
const brandCols = sql`b.id, b.name, b.slug, b.created_at,
  (select count(*)::int from products p where p.brand_id = b.id and p.deleted_at is null) as n`;

const brands = os.catalogAdmin.brands
  .use(requireStaff("catalog.manage"))
  .handler(async ({ input, context: { db } }) => {
    const r = await db.execute<BrandRow>(sql`
    select ${brandCols} from brands b where (${input.q} = '' or b.name ilike ${`%${input.q}%`}) order by b.name limit 500`);
    return r.rows.map(toBrand);
  });

const renameBrand = os.catalogAdmin.renameBrand
  .use(requireStaff("catalog.manage"))
  .handler(async ({ input, context }) => {
    const { db } = context;
    const name = cleanBrandName(input.name);
    if (!name) throw badRequest("Enter a brand name.");
    return db.transaction(async (tx) => {
      const cur = await tx.execute<{ name: string }>(
        sql`select name from brands where id = ${input.id} for update`,
      );
      if (!cur.rows[0]) throw notFound("Brand");
      const clash = await tx.execute(
        sql`select 1 from brands where lower(name) = lower(${name}) and id <> ${input.id}`,
      );
      if (clash.rows[0])
        throw conflict(`A brand called "${name}" already exists. Merge into it instead.`);
      let slug = slugify(name) || "brand";
      const taken = await tx.execute(
        sql`select 1 from brands where slug = ${slug} and id <> ${input.id}`,
      );
      if (taken.rows[0]) slug = `${slug}-${input.id.slice(0, 6)}`;
      await tx.execute(
        sql`update brands set name = ${name}, slug = ${slug} where id = ${input.id}`,
      );
      // Search reads the brand text on the product, so keep it in step.
      await tx.execute(
        sql`update products set brand = ${name}, updated_at = now() where brand_id = ${input.id}`,
      );
      await audit(tx, context, {
        action: "brand.rename",
        entityType: "brand",
        entityId: input.id,
        before: { name: cur.rows[0].name },
        after: { name },
      });
      const r = await tx.execute<BrandRow>(
        sql`select ${brandCols} from brands b where b.id = ${input.id}`,
      );
      return toBrand(r.rows[0]!);
    });
  });

const mergeBrands = os.catalogAdmin.mergeBrands
  .use(requireStaff("catalog.manage"))
  .handler(async ({ input, context }) => {
    const { db } = context;
    return db.transaction(async (tx) => {
      const r = await tx.execute<{ id: string; name: string }>(sql`
      select id, name from brands where id in (${input.fromId}, ${input.intoId}) for update`);
      const from = r.rows.find((b) => b.id === input.fromId);
      const into = r.rows.find((b) => b.id === input.intoId);
      if (!from || !into) throw notFound("Brand");
      const moved = await tx.execute(sql`
      update products set brand_id = ${into.id}, brand = ${into.name}, updated_at = now() where brand_id = ${from.id} returning id`);
      await tx.execute(sql`delete from brands where id = ${from.id}`);
      await audit(tx, context, {
        action: "brand.merge",
        entityType: "brand",
        entityId: into.id,
        before: { from: from.name },
        after: { into: into.name, moved: moved.rows.length },
      });
      return { moved: moved.rows.length };
    });
  });

const featured = os.catalogAdmin.featured.use(requireStaff("marketing.manage")).handler(async ({ context: { db } }) => {
  const ids = await featuredIds(db);
  if (!ids.length) return [];
  const r = await db.execute<{
    id: string;
    slug: string;
    title: string;
    store_name: string;
    status: string;
  }>(sql`
    select p.id, p.slug, p.title, s.name as store_name, p.status from products p join stores s on s.id = p.store_id
    where p.id = any(${`{${ids.join(",")}}`}::uuid[]) and p.deleted_at is null`);
  const byId = new Map(r.rows.map((x) => [x.id, x]));
  return ids.flatMap((id) => {
    const p = byId.get(id);
    return p
      ? [{ id: p.id, slug: p.slug, title: p.title, storeName: p.store_name, status: p.status }]
      : [];
  });
});

const setFeatured = os.catalogAdmin.setFeatured
  .use(requireStaff("marketing.manage"))
  .handler(async ({ input, context }) => {
    const { db, user } = context;
    const ids = [...new Set(input.productIds)];
    if (ids.length) {
      const r = await db.execute<{ n: number }>(sql`
      select count(*)::int as n from products where id = any(${`{${ids.join(",")}}`}::uuid[]) and deleted_at is null`);
      if (r.rows[0]!.n !== ids.length)
        throw badRequest("One of the products no longer exists. Refresh and try again.");
    }
    const before = await featuredIds(db);
    // The change and its audit row are written together (one transaction).
    await db.transaction(async (tx) => {
      await tx.execute(sql`
      insert into settings (key, value, updated_by) values (${FEATURED_KEY}, ${JSON.stringify({ productIds: ids })}::jsonb, ${user.id})
      on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`);
      await audit(tx, context, {
        action: "home.featured",
        entityType: "setting",
        entityId: FEATURED_KEY,
        before: { productIds: before },
        after: { productIds: ids },
      });
    });
    return { count: ids.length };
  });

const findProducts = os.catalogAdmin.findProducts
  .use(requireStaff(["catalog.manage", "marketing.manage"]))
  .handler(async ({ input, context: { db } }) => {
    const r = await db.execute<{ id: string; slug: string; title: string; store_name: string }>(sql`
    select p.id, p.slug, p.title, s.name as store_name from products p join stores s on s.id = p.store_id
    where p.status = 'active' and p.deleted_at is null and (p.title ilike ${`%${input.q}%`} or p.brand ilike ${`%${input.q}%`})
    order by p.sold_count desc limit 20`);
    return r.rows.map((p) => ({ id: p.id, slug: p.slug, title: p.title, storeName: p.store_name }));
  });

export const catalogAdminRouter = {
  brands,
  renameBrand,
  mergeBrands,
  featured,
  setFeatured,
  findProducts,
};

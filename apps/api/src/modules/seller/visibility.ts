import { sql } from "drizzle-orm";
import type { Tx } from "../../db";
import { badRequest, os, sellerCan } from "../../orpc";

/**
 * Hide and show products (one, or many at once from the product list: SW1). Only live (active) and hidden
 * (archived) products of the member's own shop change; drafts and products waiting for review can't be shown
 * before they're approved. Every change is written to the audit trail with who made it and in which role.
 */

type Actor = {
  user: { id: string };
  sellerRole: string;
  storeId: string;
  ip: string | null;
  requestId: string;
};

/** One audit row per product that changed, so each product's history shows it. */
async function auditVisibility(
  tx: Tx,
  c: Actor,
  productIds: string[],
  visible: boolean,
  bulk: boolean,
) {
  if (!productIds.length) return;
  await tx.execute(sql`
    insert into audit_logs (actor_id, actor_role, action, entity_type, entity_id, before, after, ip, request_id)
    select ${c.user.id}::uuid, ${`seller:${c.sellerRole}`}::text, ${visible ? "seller.product.show" : "seller.product.hide"}, 'product', id::text,
      ${JSON.stringify({ status: visible ? "archived" : "active" })}::jsonb,
      ${JSON.stringify({ status: visible ? "active" : "archived", storeId: c.storeId, bulk })}::jsonb,
      ${c.ip}::text, ${c.requestId}::text
    from unnest(${`{${productIds.join(",")}}`}::uuid[]) as id`);
}

const setProductVisible = os.seller.setProductVisible
  .use(sellerCan("catalog"))
  .handler(async ({ input, context }) =>
    context.db.transaction(async (tx) => {
      const to = input.visible ? "active" : "archived";
      const cur = await tx.execute<{ status: string }>(sql`
        select status from products where id = ${input.productId} and store_id = ${context.storeId}
          and deleted_at is null and status in ('active', 'archived') for update`);
      if (!cur.rows[0])
        throw badRequest("This product is waiting for review and can't be changed yet.");
      if (cur.rows[0].status !== to) {
        await tx.execute(
          sql`update products set status = ${to}, updated_at = now() where id = ${input.productId}`,
        );
        await auditVisibility(tx, context, [input.productId], input.visible, false);
      }
      return { status: to };
    }),
  );

const setProductsVisible = os.seller.setProductsVisible
  .use(sellerCan("catalog"))
  .handler(async ({ input, context }) => {
    const ids = [...new Set(input.productIds)];
    const to = input.visible ? "active" : "archived";
    return context.db.transaction(async (tx) => {
      // Locked in a fixed order so two bulk changes at once can't deadlock.
      const own = await tx.execute<{ id: string; status: string }>(sql`
        select id, status from products
        where id = any(${`{${ids.join(",")}}`}::uuid[]) and store_id = ${context.storeId}
          and deleted_at is null and status in ('active', 'archived')
        order by id for update`);
      const moving = own.rows.filter((p) => p.status !== to).map((p) => p.id);
      if (moving.length) {
        await tx.execute(sql`
          update products set status = ${to}, updated_at = now() where id = any(${`{${moving.join(",")}}`}::uuid[])`);
        await auditVisibility(tx, context, moving, input.visible, true);
      }
      return { changed: moving.length, skipped: ids.length - own.rows.length };
    });
  });

export const visibilityRouter = { setProductVisible, setProductsVisible };

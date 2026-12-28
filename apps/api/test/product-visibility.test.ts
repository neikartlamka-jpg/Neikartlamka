import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectError, newPhone, ok, q, rpc, shop, signIn, type Shop, stepUpDone } from "./helpers";

/**
 * SW1: a shop hides or shows many products at once. Only its own live or hidden products change, staff need the
 * catalogue permission, and every product that changes gets its own audit line (as a single hide/show does).
 */

let s: Shop;
let other: Shop;
let ids: string[];

/** A shop staff member with `role` (invite accepted on their first call). */
async function hire(owner: Shop, role: "packer" | "catalog") {
  const phone = newPhone();
  await stepUpDone(owner.token);
  await ok("staff.invite", { phone: phone.slice(3), role }, owner.token);
  return signIn(phone);
}

const statuses = async (productIds: string[]) =>
  Object.fromEntries(
    (
      await q<{ id: string; status: string }>(
        `select id, status from products where id = any($1::uuid[])`,
        [productIds],
      )
    ).map((r) => [r.id, r.status]),
  );

beforeAll(async () => {
  [s, other] = [await shop(106), await shop(105)];
  ids = [...new Set(s.variants.map((v) => v.productId))].slice(0, 3);
  expect(ids).toHaveLength(3);
});

afterAll(async () => {
  // Leave the seeded catalogue as it was for the other files.
  await q(`update products set status = 'active' where id = any($1::uuid[])`, [ids]);
});

describe("bulk hide/show products (SW1)", () => {
  it("hides several at once, audit-logged per product, and shows them again", async () => {
    const hidden = await ok<{ changed: number; skipped: number }>(
      "seller.setProductsVisible",
      { productIds: [...ids, ids[0]], visible: false },
      s.token,
    );
    expect(hidden).toEqual({ changed: 3, skipped: 0 });
    expect(Object.values(await statuses(ids))).toEqual(["archived", "archived", "archived"]);
    const logs = await q<{
      entity_id: string;
      actor_role: string;
      after: { status: string; bulk: boolean };
    }>(
      `select entity_id, actor_role, after from audit_logs where action = 'seller.product.hide' and entity_id = any($1::text[])`,
      [ids],
    );
    expect(logs.map((l) => l.entity_id).sort()).toEqual([...ids].sort());
    expect(
      logs.every(
        (l) => l.actor_role === "seller:owner" && l.after.status === "archived" && l.after.bulk,
      ),
    ).toBe(true);

    // Already hidden: nothing changes and nothing more is logged.
    expect(
      await ok("seller.setProductsVisible", { productIds: ids, visible: false }, s.token),
    ).toEqual({ changed: 0, skipped: 0 });
    expect(
      await q(
        `select 1 from audit_logs where action = 'seller.product.hide' and entity_id = any($1::text[])`,
        [ids],
      ),
    ).toHaveLength(3);

    const shown = await ok(
      "seller.setProductsVisible",
      { productIds: ids.slice(0, 2), visible: true },
      s.token,
    );
    expect(shown).toEqual({ changed: 2, skipped: 0 });
    expect(await statuses(ids)).toEqual({
      [ids[0]!]: "active",
      [ids[1]!]: "active",
      [ids[2]!]: "archived",
    });
  });

  it("never touches another shop's products or ones waiting for review", async () => {
    const theirs = other.variants[0]!.productId;
    const [pending] = await q<{ id: string }>(
      `insert into products (store_id, category_id, title, slug, status)
       select store_id, category_id, 'Bulk test pending item', 'bulk-test-pending-' || substr(md5(random()::text), 1, 8), 'pending_review'
       from products where id = $1 returning id`,
      [ids[0]],
    );
    const r = await ok(
      "seller.setProductsVisible",
      { productIds: [ids[2], theirs, pending!.id], visible: true },
      s.token,
    );
    expect(r).toEqual({ changed: 1, skipped: 2 });
    expect(await statuses([theirs, pending!.id])).toEqual({
      [theirs]: "active",
      [pending!.id]: "pending_review",
    });
    await q(`delete from products where id = $1`, [pending!.id]);
  });

  it("needs the catalogue permission: a packer can't, a catalogue assistant can", async () => {
    const packer = await hire(s, "packer");
    expectError(
      await rpc("seller.setProductsVisible", { productIds: ids, visible: false }, packer),
      "FORBIDDEN",
    );
    const catalog = await hire(s, "catalog");
    expect(
      await ok("seller.setProductsVisible", { productIds: [ids[0]], visible: false }, catalog),
    ).toEqual({ changed: 1, skipped: 0 });
    const [log] = await q<{ actor_role: string }>(
      `select actor_role from audit_logs where action = 'seller.product.hide' and entity_id = $1 order by created_at desc limit 1`,
      [ids[0]],
    );
    expect(log!.actor_role).toBe("seller:catalog");
    // A single hide/show is logged the same way.
    await ok("seller.setProductVisible", { productId: ids[0], visible: true }, catalog);
    const [single] = await q<{ after: { bulk: boolean } }>(
      `select after from audit_logs where action = 'seller.product.show' and entity_id = $1 order by created_at desc limit 1`,
      [ids[0]],
    );
    expect(single!.after.bulk).toBe(false);
    expectError(
      await rpc("seller.setProductsVisible", { productIds: [], visible: true }, s.token),
      "BAD_REQUEST",
    );
  });
});

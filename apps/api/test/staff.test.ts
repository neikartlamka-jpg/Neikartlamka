import { resetStepUpForTests } from "../src/lib/step-up";
import { beforeAll, describe, expect, it } from "vitest";
import type { SellerHome, StaffInvite, StaffList, StaffMe } from "@toumun/contracts";
import { expectError, newCustomer, newPhone, ok, place, q, rpc, shop, signIn, type Shop, stepUpDone } from "./helpers";
import { procedurePaths } from "./procedures";
import { isSellerOnly, SAMPLE_INPUT } from "./samples";

/** Each seller procedure and the permission it needs (packages/contracts/src/staff.ts). */
const NEEDS: Record<string, "any" | "orders" | "catalog" | "reports" | "settings" | "payouts" | "staff"> = {
  "seller.home": "any",
  "staff.me": "any",
  "seller.setOpen": "settings",
  "seller.orders": "orders",
  "seller.orderAction": "orders",
  "seller.cancelRequestDecision": "orders",
  "seller.setCourier": "orders",
  "seller.returns": "orders",
  "seller.returnDecision": "orders",
  "seller.returnReceived": "orders",
  // The disputes tab needs orders; a member's own questions (tab "mine", detail, reply) are open to any member.
  "seller.disputes.list": "orders",
  "seller.disputes.detail": "any",
  "seller.disputes.reply": "any",
  "seller.packingSlip": "orders",
  "seller.invoice": "orders",
  "seller.products": "catalog",
  "seller.product": "catalog",
  "seller.updateProduct": "catalog",
  "seller.deleteProduct": "catalog",
  "seller.submitProduct": "catalog",
  "seller.saveVariant": "catalog",
  "seller.removeVariant": "catalog",
  "seller.updateVariant": "catalog",
  "seller.setProductVisible": "catalog",
  "seller.setProductsVisible": "catalog",
  "seller.categories": "catalog",
  "seller.createProduct": "catalog",
  "seller.payouts": "payouts",
  "staff.list": "staff",
  "staff.invite": "staff",
  "staff.cancelInvite": "staff",
  "staff.setRole": "staff",
  "staff.remove": "staff",
  "onboarding.settings": "settings",
  "onboarding.updateSettings": "settings",
  "stock.list": "catalog",
  "stock.update": "catalog",
  "stock.movements": "catalog",
  "store.get": "settings",
  "store.update": "settings",
  "reviews.list": "catalog",
  "reviews.reply": "catalog",
  "reviews.report": "catalog",
  "promotions.list": "catalog",
  "promotions.create": "catalog",
  "promotions.update": "catalog",
  "promotions.products": "catalog",
  "promotions.pause": "catalog",
  "reports.sales": "reports",
  "reports.stock": "reports",
  "reports.breakdown": "reports",
};
/** Would really change the shop (other test files read it), so only the refusal is checked. */
const CHANGES_SHOP = new Set(["onboarding.updateSettings", "store.update", "promotions.create", "seller.setOpen"]);
const SHOP_MODULES = ["seller.", "staff.", "stock.", "store.", "reviews.", "promotions.", "reports."];
const ROLE_CAN: Record<string, string[]> = {
  manager: ["any", "orders", "catalog", "reports", "settings"],
  packer: ["any", "orders"],
  catalog: ["any", "catalog"],
};

/** Signs up a new phone, has the shop owner invite it with `role`, and returns its token (invite accepted on first call). */
async function hire(owner: Shop, role: "manager" | "packer" | "catalog") {
  const phone = newPhone();
  await stepUpDone(owner.token);
  const inv = await ok<StaffInvite>("staff.invite", { phone: phone.slice(3), role }, owner.token);
  expect(inv.phone).toBe(phone);
  const token = await signIn(phone);
  const me = await ok<{ id: string }>("account.me", {}, token);
  return { phone, token, userId: me.id, inviteId: inv.id };
}

describe("seller staff accounts", () => {
  let a: Shop;
  let b: Shop;
  let orderAtA: string;
  const staff: Record<string, { token: string; userId: string; phone: string; inviteId: string }> = {};

  beforeAll(async () => {
    [a, b] = await Promise.all([shop(105), shop(107)]);
    const c = await newCustomer();
    orderAtA = (await place(c, [{ variantId: a.variants[0]!.id, qty: 1 }], "cod")).sellerOrderIds[0]!;
    for (const role of ["manager", "packer", "catalog"] as const) staff[role] = await hire(a, role);
  });

  it("every seller procedure has a permission in this test", () => {
    const shopProcs = procedurePaths().filter((p) => isSellerOnly(p) || SHOP_MODULES.some((m) => p.startsWith(m)));
    for (const p of shopProcs) expect(NEEDS, `add ${p} to NEEDS`).toHaveProperty([p]);
  });

  it("an invite is accepted when the invited phone signs in, and is audited", async () => {
    const me = await ok<StaffMe>("staff.me", {}, staff.packer!.token);
    expect(me.role).toBe("packer");
    expect(me.permissions).toEqual(["orders"]);
    const [inv] = await q<{ accepted_by: string; accepted_at: Date | null }>(`select accepted_by, accepted_at from seller_invites where id = $1`, [staff.packer!.inviteId]);
    expect(inv!.accepted_by).toBe(staff.packer!.userId);
    expect(inv!.accepted_at).not.toBeNull();
    const logs = await q<{ action: string }>(`select action from audit_logs where entity_type = 'seller' and entity_id = $1 and action like 'seller.staff.%'`, [a.sellerId]);
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["seller.staff.invite", "seller.staff.accept"]));
    // The others join on their first shop request too.
    const before = await ok<StaffList>("staff.list", {}, a.token);
    expect(before.invites).toHaveLength(2);
    for (const r of ["manager", "catalog"]) await ok("staff.me", {}, staff[r]!.token);
    const list = await ok<StaffList>("staff.list", {}, a.token);
    expect(list.members.map((m) => m.role).sort()).toEqual(["catalog", "manager", "owner", "packer"]);
    expect(list.invites).toEqual([]);
  });

  it("an invited email is linked only once it is verified", async () => {
    const phone = newPhone();
    const token = await signIn(phone);
    const { id } = await ok<{ id: string }>("account.me", {}, token);
    const email = `staff-${id.slice(0, 8)}@example.com`;
    await q(`update users set email = $1, email_verified = false where id = $2`, [email, id]);
    await stepUpDone(a.token);
    await ok("staff.invite", { email: email.toUpperCase(), role: "packer" }, a.token);
    expectError(await rpc("seller.home", {}, token), "FORBIDDEN");
    await q(`update users set email_verified = true where id = $1`, [id]);
    expect((await ok<SellerHome>("seller.home", {}, token)).me.role).toBe("packer");
    await ok("staff.remove", { userId: id }, a.token);
  });

  it.each(Object.keys(ROLE_CAN))("%s: allowed and refused procedures follow the role", async (role) => {
    const token = staff[role]!.token;
    for (const [p, need] of Object.entries(NEEDS)) {
      const allowed = ROLE_CAN[role]!.includes(need);
      if (allowed && CHANGES_SHOP.has(p)) continue;
      const r = await rpc(p, SAMPLE_INPUT[p] ?? {}, token);
      if (allowed) expect(r.status, `${role} ${p}: ${r.message}`).not.toBe(403);
      else expect({ p, status: r.status, code: r.code }).toEqual({ p, status: 403, code: "FORBIDDEN" });
    }
  });

  it("a packer sees orders and can pack, but no earnings or bank details", async () => {
    const t = staff.packer!.token;
    const home = await ok<SellerHome>("seller.home", {}, t);
    expect(home.balancePaise).toBe(0);
    expect(home.totals.earningsPaise).toBe(0);
    expect(home.totals.pendingPayoutPaise).toBe(0);
    expect(home.totals.salesPaise).toBe(0);
    expect(home.today.salesPaise).toBe(0);
    expectError(await rpc("seller.payouts", {}, t), "FORBIDDEN");
    const res = await fetchPdf("/pdf/statement", t);
    expect(res.status).toBe(403);
    const rows = await ok<{ id: string }[]>("seller.orders", { tab: "new" }, t);
    expect(rows.map((r) => r.id)).toContain(orderAtA);
    expect((await ok<{ status: string }>("seller.orderAction", { id: orderAtA, action: "accept" }, t)).status).toBe("accepted");
    expect((await rpc("seller.packingSlip", { id: orderAtA }, t)).status).toBe(200);
  });

  it("a manager sees sales but not payouts, and can't manage staff", async () => {
    const t = staff.manager!.token;
    const home = await ok<SellerHome>("seller.home", {}, t);
    expect(home.balancePaise).toBe(0);
    expect(home.totals.earningsPaise).toBe(0);
    const owner = await ok<SellerHome>("seller.home", {}, a.token);
    expect(home.totals.salesPaise).toBe(owner.totals.salesPaise);
    expect(owner.me.role).toBe("owner");
    expectError(await rpc("staff.invite", { phone: newPhone().slice(3), role: "packer" }, t), "FORBIDDEN");
    expectError(await rpc("staff.remove", { userId: staff.packer!.userId }, t), "FORBIDDEN");
  });

  it("staff of shop A see none of shop B", async () => {
    const t = staff.manager!.token;
    const v = b.variants[0]!;
    expectError(await rpc("seller.updateVariant", { variantId: v.id, pricePaise: 100, mrpPaise: 100, onHand: 0, isActive: false }, t), "NOT_FOUND");
    for (const tab of ["new", "preparing", "ready", "history"]) {
      const rows = await ok<{ id: string }[]>("seller.orders", { tab }, t);
      if (rows.length) expect(await q(`select id from seller_orders where id = any($1::uuid[]) and store_id <> $2`, [rows.map((r) => r.id), a.storeId])).toEqual([]);
    }
    expect((await ok<SellerHome>("seller.home", {}, t)).store.id).toBe(a.storeId);
    // B's owner can't touch A's staff, and can't see them.
    expectError(await rpc("staff.remove", { userId: staff.manager!.userId }, b.token), "NOT_FOUND");
    expectError(await rpc("staff.setRole", { userId: staff.manager!.userId, role: "packer" }, b.token), "NOT_FOUND");
    const listB = await ok<StaffList>("staff.list", {}, b.token);
    expect(listB.members.some((m) => m.userId === staff.manager!.userId)).toBe(false);
    // Someone already working at A can't be invited by B.
    await stepUpDone(b.token);
    expectError(await rpc("staff.invite", { phone: staff.manager!.phone, role: "packer" }, b.token), "CONFLICT");
  });

  it("inviting someone needs the owner's step-up code, which then covers more invites for 5 minutes", async () => {
    const owner = await signIn("+919800000103");
    const [u] = await q<{ user_id: string }>(`select user_id from sessions where token = $1`, [owner]);
    await resetStepUpForTests();
    const r = await rpc("staff.invite", { phone: newPhone().slice(3), role: "packer" }, owner);
    expectError(r, "FORBIDDEN");
    expect(JSON.stringify(r.body)).toContain("stepUpRequired");
    const { devCode } = await ok<{ devCode: string }>("account.stepUpStart", { purpose: "staff" }, owner);
    await ok("staff.invite", { phone: newPhone().slice(3), role: "packer", stepUpCode: devCode }, owner);
    // A second and third invite right after: no new code needed (and no new SMS).
    await ok("staff.invite", { phone: newPhone().slice(3), role: "packer" }, owner);
    await ok("staff.invite", { email: `invite-${Date.now()}@neikart.test`, role: "packer" }, owner);
    // The 5 minutes are for staff invites only.
    expectError(await rpc("onboarding.savePayout", { method: "upi", holderName: "Owner", upiId: "owner@okbank" }, owner), "FORBIDDEN");
    expect(u).toBeTruthy();
  });

  it("the owner can't be changed or removed, and an owner can't change themselves", async () => {
    const [owner] = await q<{ user_id: string }>(`select user_id from seller_members where seller_id = $1 and role = 'owner'`, [a.sellerId]);
    expectError(await rpc("staff.setRole", { userId: owner!.user_id, role: "packer" }, a.token), "BAD_REQUEST");
    expectError(await rpc("staff.remove", { userId: owner!.user_id }, a.token), "BAD_REQUEST");
    expectError(await rpc("staff.invite", { phone: "12345", role: "packer" }, a.token), "BAD_REQUEST");
  });

  it("changing a role takes effect on the next call and is audited", async () => {
    const t = staff.catalog!.token;
    expectError(await rpc("seller.orders", { tab: "new" }, t), "FORBIDDEN");
    const m = await ok<{ role: string }>("staff.setRole", { userId: staff.catalog!.userId, role: "packer" }, a.token);
    expect(m.role).toBe("packer");
    expect((await rpc("seller.orders", { tab: "new" }, t)).status).toBe(200);
    expectError(await rpc("seller.products", {}, t), "FORBIDDEN");
    const [log] = await q<{ before: { role: string }; after: { role: string } }>(
      `select before, after from audit_logs where action = 'seller.staff.set_role' and entity_id = $1 order by created_at desc limit 1`,
      [a.sellerId],
    );
    expect(log).toMatchObject({ before: { role: "catalog" }, after: { role: "packer" } });
  });

  it("removing a member revokes access at once, and is audited", async () => {
    const t = staff.catalog!.token;
    expect((await rpc("seller.home", {}, t)).status).toBe(200);
    await ok("staff.remove", { userId: staff.catalog!.userId }, a.token);
    expectError(await rpc("seller.home", {}, t), "FORBIDDEN");
    expectError(await rpc("seller.orders", { tab: "new" }, t), "FORBIDDEN");
    // The accepted invite doesn't bring them back.
    expectError(await rpc("staff.me", {}, t), "FORBIDDEN");
    expect(await q(`select 1 from audit_logs where action = 'seller.staff.remove' and entity_id = $1 and before->>'userId' = $2`, [a.sellerId, staff.catalog!.userId])).toHaveLength(1);
  });

  it("a cancelled invite is never accepted", async () => {
    const phone = newPhone();
    await stepUpDone(a.token);
    const inv = await ok<StaffInvite>("staff.invite", { phone, role: "manager" }, a.token);
    expectError(await rpc("staff.invite", { phone, role: "packer" }, a.token), "CONFLICT");
    await ok("staff.cancelInvite", { id: inv.id }, a.token);
    expectError(await rpc("staff.cancelInvite", { id: inv.id }, b.token), "NOT_FOUND");
    const token = await signIn(phone);
    expectError(await rpc("seller.home", {}, token), "FORBIDDEN");
    expect(await q(`select 1 from audit_logs where action = 'seller.staff.cancel_invite' and entity_id = $1`, [a.sellerId])).not.toHaveLength(0);
  });
});

async function fetchPdf(path: string, token: string) {
  const { app } = await import("../src/app");
  return app.request(path, { headers: { authorization: `Bearer ${token}` } });
}

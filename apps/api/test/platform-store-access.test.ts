import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OnboardingState } from "@toumun/contracts";
import { app } from "../src/app";
import { PLATFORM_STORE_MESSAGE } from "../src/orpc";
import { expectError, newPhone, ok, q, rpc, shop, signIn } from "./helpers";

/**
 * phase2plan.md 4.18: the platform's own store is one seller record flagged as platform-owned. Staff manage it from
 * the admin panel; nobody signs in to the seller website or app for it. Every seller procedure, the seller PDFs and
 * the onboarding steps refuse it with one plain message, while the admin own-store procedures keep working.
 */

let platformSellerId: string;
let originalOwner: string;
let member: { token: string; id: string };
let ownerAccount: { token: string; id: string };

async function person(role = "customer") {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1 where phone_number = $2 returning id`, [role, phone]);
  return { token, id: u!.id };
}

beforeAll(async () => {
  const [p] = await q<{ id: string; owner_user_id: string }>(`select id, owner_user_id from sellers where is_platform_owned`);
  platformSellerId = p!.id;
  originalOwner = p!.owner_user_id;
  // A staff member somehow added to the platform store, and an account that owns it (both staff, like "NEIKart Staff").
  member = await person("seller");
  await q(`insert into seller_members (seller_id, user_id, role) values ($1, $2, 'manager') on conflict do nothing`, [platformSellerId, member.id]);
  ownerAccount = await person("admin,seller");
  await q(`update sellers set owner_user_id = $1 where id = $2`, [ownerAccount.id, platformSellerId]);
  await q(`insert into seller_members (seller_id, user_id, role) values ($1, $2, 'owner') on conflict do nothing`, [platformSellerId, ownerAccount.id]);
});

afterAll(async () => {
  await q(`delete from seller_members where seller_id = $1 and user_id = any($2::uuid[])`, [platformSellerId, [member.id, ownerAccount.id]]);
  await q(`update sellers set owner_user_id = $1 where id = $2`, [originalOwner, platformSellerId]);
});

describe("the platform store can't be opened from the seller panel", () => {
  it("refuses every kind of seller procedure for a member and for the owner, with the admin-panel message", async () => {
    for (const who of [member, ownerAccount])
      for (const [path, input] of [
        ["seller.home", {}],
        ["seller.orders", { tab: "new" }],
        ["seller.products", {}],
        ["seller.disputes.list", { tab: "disputes", show: "open" }],
        ["staff.me", {}],
        ["onboarding.settings", {}],
      ] as const) {
        const r = await rpc(path, input, who.token);
        expectError(r, "FORBIDDEN");
        expect(r.message, path).toBe(PLATFORM_STORE_MESSAGE);
      }
  });

  it("onboarding says it's the platform store and refuses changes to it", async () => {
    const st = await ok<OnboardingState>("onboarding.state", {}, ownerAccount.token);
    expect(st.status).toBe("active");
    expect(st.platformStore).toBe(true);
    const payout = await rpc("onboarding.savePayout", { method: "upi", holderName: "NEIKart", upiId: "neikart@okbank" }, ownerAccount.token);
    expectError(payout, "FORBIDDEN");
    expect(payout.message).toBe(PLATFORM_STORE_MESSAGE);
    expectError(await rpc("onboarding.submit", {}, ownerAccount.token), "FORBIDDEN");
  });

  it("refuses the shop statement and report PDFs", async () => {
    for (const path of ["/pdf/statement", "/pdf/report?days=30"]) {
      const res = await app.request(path, { headers: { authorization: `Bearer ${ownerAccount.token}` } });
      expect(res.status, path).toBe(403);
      expect(((await res.json()) as { message: string }).message).toBe(PLATFORM_STORE_MESSAGE);
    }
  });

  it("a person in a real shop and the platform store still opens their real shop", async () => {
    const s = await shop(101);
    const [u] = await q<{ id: string }>(`select id from users where phone_number = $1`, [s.phone]);
    await q(`insert into seller_members (seller_id, user_id, role) values ($1, $2, 'manager') on conflict do nothing`, [platformSellerId, u!.id]);
    try {
      const home = await ok<{ store: { id: string } }>("seller.home", {}, s.token);
      expect(home.store.id).toBe(s.storeId);
    } finally {
      await q(`delete from seller_members where seller_id = $1 and user_id = $2`, [platformSellerId, u!.id]);
    }
  });

  it("other shops are unaffected and onboarding says they're not the platform store", async () => {
    const s = await shop(102);
    await ok("seller.home", {}, s.token);
    expect((await ok<OnboardingState>("onboarding.state", {}, s.token)).platformStore).toBe(false);
  });

  it("the admin own-store procedures keep working for the same staff account", async () => {
    const summary = await ok<{ sellerId: string }>("admin.ownStore.summary", {}, ownerAccount.token);
    expect(summary.sellerId).toBe(platformSellerId);
    await ok("admin.ownStore.packingQueue", {}, ownerAccount.token);
  });
});

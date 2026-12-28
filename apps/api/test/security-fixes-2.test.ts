/**
 * Regression tests for the second security review (25 Dec 2026). Each test failed before its fix:
 *  1. two-person rule on money settings (any payment fee rise, switch to "shops pay", raised approval limits);
 *  2. /rpc handed the client's own x-tb-client-ip to Better Auth (stored as a new session's address);
 *  3. staff photo/banner uploads skipped the staff session checks (second step, idle limit);
 *  4. the staff member who registered a shop could approve it;
 *  5. marketing staff could publish Terms / Privacy (and make everyone accept again).
 */
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AdminPageDetail, MoneySettingsView, OnboardingState, PlatformSettingsView, SellerProfile, SellerReview } from "@toumun/contracts";
import { app } from "../src/app";
import { db } from "../src/db";
import { getApprovalLimits } from "../src/lib/approvals";
import { expectError, localityId, newCustomer, newPhone, ok, ORIGIN, q, rpc, signIn, signInWithoutMfa } from "./helpers";

type Staff = { token: string; id: string };
async function staff(role: string): Promise<Staff> {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1, name = $2 where phone_number = $3 returning id`, [role, `Sec2 ${role}`, phone]);
  return { token, id: u!.id };
}

let owner: Staff;
let owner2: Staff;
let finance: Staff;
let admin: Staff;
let admin2: Staff;
let catalog: Staff;
let support: Staff;
let saved: { key: string; value: unknown }[] = [];
const KINDS = `('payment_fee_change', 'approval_limits_change')`;

beforeAll(async () => {
  [owner, owner2, finance, admin, admin2, catalog, support] = [
    await staff("superadmin"),
    await staff("superadmin"),
    await staff("finance"),
    await staff("admin"),
    await staff("admin"),
    await staff("catalog"),
    await staff("support"),
  ];
  saved = await q(`select key, value from settings where key in ('payouts', 'approvals', 'money')`);
  await q(`update approval_requests set status = 'cancelled' where kind in ${KINDS} and status = 'pending'`);
});

afterAll(async () => {
  await q(`update approval_requests set status = 'cancelled' where kind in ${KINDS} and status = 'pending'`);
  await q(`delete from settings where key in ('payouts', 'approvals', 'money')`);
  for (const s of saved) await q(`insert into settings (key, value) values ($1, $2::jsonb)`, [s.key, JSON.stringify(s.value)]);
});

// 1. Money settings --------------------------------------------------------------------------------------------------

async function moneyNow(token: string) {
  const v = await ok<PlatformSettingsView>("admin.platform.get", {}, token);
  const { paymentFeePending: _p, approvalLimitsPending: _l, ...money } = v.money;
  return money;
}

async function setMoney(value: Record<string, unknown>) {
  await q(
    `insert into settings (key, value) values ('money', $1::jsonb) on conflict (key) do update set value = settings.value || excluded.value`,
    [JSON.stringify(value)],
  );
}
async function setLimits(value: Record<string, unknown>) {
  await q(
    `insert into settings (key, value) values ('approvals', $1::jsonb) on conflict (key) do update set value = settings.value || excluded.value`,
    [JSON.stringify(value)],
  );
}

describe("two-person rule on money settings", () => {
  it("a 1-point payment fee rise (the old free step) and a switch to 'shops pay' at 0% both wait for approval", async () => {
    await setMoney({ gatewayFeePolicy: "seller", paymentFeeBps: 100 });
    const money = await moneyNow(owner.token);
    // One percentage point used to save straight away, so 1% → 5% took four saves and nobody else.
    expectError(await rpc("admin.platform.saveMoney", { ...money, paymentFeeBps: 200 }, owner.token), "BAD_REQUEST");
    const asked = await ok<MoneySettingsView>("admin.platform.saveMoney", { ...money, paymentFeeBps: 200, paymentFeeReason: "Cashfree rates" }, owner.token);
    expect(asked).toMatchObject({ paymentFeeBps: 100, paymentFeePending: { paymentFeeBps: 200, mine: true } });
    await ok("admin.approvals.decide", { id: asked.paymentFeePending!.approvalId, decision: "reject", note: "Not now" }, finance.token);

    await setMoney({ gatewayFeePolicy: "platform", paymentFeeBps: 0 });
    const m2 = await moneyNow(owner.token);
    const sw = await ok<MoneySettingsView>("admin.platform.saveMoney", { ...m2, gatewayFeePolicy: "seller", paymentFeeBps: 0, paymentFeeReason: "Shops pay" }, owner.token);
    expect(sw.gatewayFeePolicy).toBe("platform");
    expect(sw.paymentFeePending).toMatchObject({ gatewayFeePolicy: "seller", paymentFeeBps: 0 });
    await ok("admin.approvals.decide", { id: sw.paymentFeePending!.approvalId, decision: "reject", note: "Not now" }, finance.token);
  });

  it("raising an approval limit waits for a second person; lowering applies now; no change while one is pending", async () => {
    await setLimits({ refundSelfLimitPaise: 200_000, payoutRunLimitPaise: 5_000_000, adjustmentLimitPaise: 0 });
    const money = await moneyNow(owner.token);
    expect(money).toMatchObject({ refundSelfLimitPaise: 200_000, payoutRunLimitPaise: 5_000_000, adjustmentLimitPaise: 0 });

    // Each of the three limits, raised alone, needs a reason (it goes to a second person).
    for (const k of ["refundSelfLimitPaise", "payoutRunLimitPaise", "adjustmentLimitPaise"] as const)
      expectError(await rpc("admin.platform.saveMoney", { ...money, [k]: money[k] + 100_000 }, owner.token), "BAD_REQUEST");
    expect(await getApprovalLimits(db)).toMatchObject({ refundSelfLimitPaise: 200_000, payoutRunLimitPaise: 5_000_000, adjustmentLimitPaise: 0 });

    // Raise one and lower another in the same save: the lower one applies now, the raise waits.
    const asked = await ok<MoneySettingsView>(
      "admin.platform.saveMoney",
      { ...money, refundSelfLimitPaise: 1_000_000, payoutRunLimitPaise: 4_000_000, paymentFeeReason: "Busy season" },
      owner.token,
    );
    expect(asked).toMatchObject({ refundSelfLimitPaise: 200_000, payoutRunLimitPaise: 4_000_000 });
    expect(asked.approvalLimitsPending).toMatchObject({ refundSelfLimitPaise: 1_000_000, payoutRunLimitPaise: 4_000_000, adjustmentLimitPaise: 0, mine: true });
    expect(await getApprovalLimits(db)).toMatchObject({ refundSelfLimitPaise: 200_000, payoutRunLimitPaise: 4_000_000 });
    const [req] = await q<{ summary: string; reason: string }>(`select summary, reason from approval_requests where id = $1`, [asked.approvalLimitsPending!.approvalId]);
    expect(req).toMatchObject({ reason: "Busy season" });
    expect(req!.summary).toContain("refunds");

    // While it waits, the limits can't change (even downwards); other money settings still save.
    const now = await moneyNow(owner.token);
    expectError(await rpc("admin.platform.saveMoney", { ...now, adjustmentLimitPaise: 0, refundSelfLimitPaise: 100_000 }, owner.token), "CONFLICT");
    await ok("admin.platform.saveMoney", { ...now, newSellerHoldDays: now.newSellerHoldDays }, owner.token);

    // The asker can't approve; the second person can, and the limit then applies (audited).
    expectError(await rpc("admin.approvals.decide", { id: asked.approvalLimitsPending!.approvalId, decision: "approve", note: "" }, owner.token), "FORBIDDEN");
    await ok("admin.approvals.decide", { id: asked.approvalLimitsPending!.approvalId, decision: "approve", note: "OK" }, owner2.token);
    expect(await getApprovalLimits(db)).toMatchObject({ refundSelfLimitPaise: 1_000_000, payoutRunLimitPaise: 4_000_000 });
    const [log] = await q<{ actor_id: string; before: { refundSelfLimitPaise: number }; after: { refundSelfLimitPaise: number } }>(
      `select actor_id, before, after from audit_logs where action = 'settings.approval_limits' order by seq desc limit 1`,
    );
    expect(log).toMatchObject({ actor_id: owner2.id, before: { refundSelfLimitPaise: 200_000 }, after: { refundSelfLimitPaise: 1_000_000 } });
    expect((await moneyNow(owner.token)).refundSelfLimitPaise).toBe(1_000_000);

    // Lowering never needs anyone.
    const low = await ok<MoneySettingsView>("admin.platform.saveMoney", { ...(await moneyNow(owner.token)), refundSelfLimitPaise: 150_000 }, owner.token);
    expect(low).toMatchObject({ refundSelfLimitPaise: 150_000, approvalLimitsPending: null });
  });

  it("a request whose asker is no longer an owner can't be applied", async () => {
    await setLimits({ refundSelfLimitPaise: 200_000, payoutRunLimitPaise: 5_000_000, adjustmentLimitPaise: 0 });
    const asker = await staff("superadmin");
    const money = await moneyNow(asker.token);
    const asked = await ok<MoneySettingsView>("admin.platform.saveMoney", { ...money, adjustmentLimitPaise: 500_000, paymentFeeReason: "Fewer approvals" }, asker.token);
    await q(`update users set role = 'admin' where id = $1`, [asker.id]);
    expectError(await rpc("admin.approvals.decide", { id: asked.approvalLimitsPending!.approvalId, decision: "approve", note: "" }, finance.token), "FORBIDDEN");
    expect((await getApprovalLimits(db)).adjustmentLimitPaise).toBe(0);
    await ok("admin.approvals.decide", { id: asked.approvalLimitsPending!.approvalId, decision: "reject", note: "Asker left" }, finance.token);
  });
});

// 2. Client-sent IP header ------------------------------------------------------------------------------------------

describe("procedures never hand the client's own x-tb-client-ip to Better Auth", () => {
  it("changing the password (new session) doesn't store a forged address", async () => {
    const c = await newCustomer();
    await q(`update users set email = $1, email_verified = true where id = $2`, [`ip${Date.now()}@neikart.test`, c.userId]);
    const step = await ok<{ devCode: string }>("account.stepUpStart", { purpose: "password" }, c.token);
    await ok("account.changePassword", { newPassword: "first-long-password", stepUpCode: step.devCode }, c.token);
    const forged = "203.0.113.77";
    const res = await app.request("/rpc/account/changePassword", {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, authorization: `Bearer ${c.token}`, "x-tb-client-ip": forged },
      body: JSON.stringify({ json: { currentPassword: "first-long-password", newPassword: "second-long-password", signOutOthers: true } }),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const rows = await q<{ ip_address: string | null }>(`select ip_address from sessions where user_id = $1 order by created_at desc`, [c.userId]);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.ip_address).not.toBe(forged);
  });
});

// 3. Photo uploads by staff ----------------------------------------------------------------------------------------

describe("staff photo and banner uploads use the staff session checks", () => {
  const post = (token: string, kind?: "banner") =>
    app.request(`/upload/image${kind ? "?kind=banner" : ""}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: new FormData() });

  it("a staff session without the second step, or an idle one, gets 401; a live one gets through to the file check", async () => {
    for (const kind of [undefined, "banner"] as const) {
      const live = await staff("catalog");
      expect((await post(live.token, kind)).status).toBe(400); // past the checks: "Choose a photo"

      const phone = newPhone();
      const noMfa = await signInWithoutMfa(phone);
      await q(`update users set role = 'catalog' where phone_number = $1`, [phone]);
      expect((await post(noMfa, kind)).status).toBe(401);

      const idle = await staff("catalog");
      await q(`update sessions set updated_at = now() - interval '20 minutes' where token = $1`, [idle.token]);
      expect((await post(idle.token, kind)).status).toBe(401);
    }
  });

  it("staff without the permission are refused; customers too", async () => {
    expect((await post(support.token)).status).toBe(403);
    expect((await post(support.token, "banner")).status).toBe(403);
    expect((await post((await newCustomer()).token)).status).toBe(403);
  });
});

// 4. Register a shop and approve it ---------------------------------------------------------------------------------

async function kyc(token: string, docType: string, sellerId?: string) {
  const img = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#eee" } }).png().toBuffer();
  const form = new FormData();
  form.set("docType", docType);
  form.set("file", new File([new Uint8Array(img)], "doc.png", { type: "image/png" }));
  return app.request(`/upload/kyc${sellerId ? `?sellerId=${sellerId}` : ""}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form });
}

describe("the staff member who registers a shop can't approve it", () => {
  it("refused on both approval paths; someone else approves; the owner is told the payout account came from staff", async () => {
    const phone = newPhone();
    const input = {
      ownerPhone: phone,
      ownerName: "Niang Vaiphei",
      business: { legalName: "Niang Vaiphei", displayName: "Vaiphei Store", businessType: "proprietorship", pan: "ABCPV1234K", panHolderName: "Niang Vaiphei", gstEnrolmentNo: "ENR7654321" },
      shop: { name: `Vaiphei Store ${phone.slice(-4)}`, ownerName: "Niang Vaiphei", phone, contactEmail: "vaiphei@example.com", line1: "Shop 4, Tedim Road", localityId: await localityId(), deliveryRadiusM: 3000, prepMinutes: 20 },
      payout: { method: "upi", holderName: "Niang Vaiphei", upiId: "vaiphei@okaxis" },
    };
    const { sellerId } = await ok<{ sellerId: string }>("admin.sellerAdmin.register", input, admin.token);
    for (const d of ["pan", "shop_photo", "owner_photo", "address_proof"]) expect((await kyc(admin.token, d, sellerId)).status).toBe(200);

    // The owner sees that staff typed in the payout account, and sends the application themselves.
    const token = await signIn(phone);
    const st = await ok<OnboardingState>("onboarding.state", {}, token);
    expect(st.payout).toMatchObject({ method: "upi", upiId: "vaiphei@okaxis", addedByStaff: true });
    await ok("onboarding.saveBusiness", { ...input.business, pan: undefined, acceptTerms: true, channel: "web" }, token);
    await ok("onboarding.submit", {}, token);

    expect((await ok<SellerReview>("admin.sellerAdmin.review", { id: sellerId }, admin.token)).registeredByMe).toBe(true);
    expect((await ok<SellerReview>("admin.sellerAdmin.review", { id: sellerId }, admin2.token)).registeredByMe).toBe(false);
    expect((await ok<SellerProfile>("admin.sellerAdmin.profile", { id: sellerId }, admin.token)).registeredByMe).toBe(true);

    const all = { pan_name: true, gstin: true, bank: true, shop_photo: true, location: true };
    const viaQueue = await rpc("admin.sellerAdmin.decide", { id: sellerId, decision: "approve", checklist: all }, admin.token);
    expectError(viaQueue, "FORBIDDEN");
    expect(viaQueue.message).toBe("Someone else has to approve a shop you registered.");
    expectError(await rpc("admin.sellerAction", { id: sellerId, action: "approve" }, admin.token), "FORBIDDEN");
    expect((await q<{ status: string }>(`select status from sellers where id = $1`, [sellerId]))[0]!.status).toBe("kyc_pending");

    expect(await ok("admin.sellerAdmin.decide", { id: sellerId, decision: "approve", checklist: all }, admin2.token)).toEqual({ status: "active" });
  });

  it("an account the owner typed in themselves isn't marked as staff-entered", async () => {
    const phone = newPhone();
    const { sellerId } = await ok<{ sellerId: string }>(
      "admin.sellerAdmin.register",
      {
        ownerPhone: phone,
        ownerName: "Hoih Zou",
        business: { legalName: "Hoih Zou", displayName: "Zou Mart", businessType: "individual", pan: "ABCPZ1234K", panHolderName: "Hoih Zou" },
        shop: { name: `Zou Mart ${phone.slice(-4)}`, ownerName: "Hoih Zou", phone, contactEmail: "zou@example.com", line1: "Shop 1, Tedim Road", localityId: await localityId(), deliveryRadiusM: 2000, prepMinutes: 15 },
        payout: { method: "upi", holderName: "Hoih Zou", upiId: "staffpick@okaxis" },
      },
      admin.token,
    );
    expect(sellerId).toBeTruthy();
    const token = await signIn(phone);
    const st = await ok<OnboardingState>("onboarding.savePayout", { method: "upi", holderName: "Hoih Zou", upiId: "hoihzou@okaxis" }, token);
    expect(st.payout).toMatchObject({ upiId: "hoihzou@okaxis", addedByStaff: false });
  });
});

// 5. Legal pages ---------------------------------------------------------------------------------------------------

describe("publishing a page people accept is the owner's", () => {
  it("marketing staff can edit the Privacy draft but not publish it; ordinary pages they can", async () => {
    const [privacy] = await q<{ id: string; version: number }>(`select id, version from cms_pages where slug = 'privacy'`);
    const draft = await ok<AdminPageDetail>("admin.pageSaveDraft", { id: privacy!.id, title: "Privacy Policy", bodyMd: "## Privacy\n\nA draft from marketing." }, catalog.token);
    expect(draft).toMatchObject({ hasDraft: true, acceptable: true, mayPublish: false });
    const r = await rpc("admin.pagePublish", { id: privacy!.id, expectedVersion: Math.max(1, privacy!.version), changeNote: "Marketing tries", requiresReaccept: true }, catalog.token);
    expectError(r, "FORBIDDEN");
    expect(r.message).toContain("Only the owner can publish this page");
    expect((await q<{ version: number }>(`select version from cms_pages where id = $1`, [privacy!.id]))[0]!.version).toBe(privacy!.version);
    await ok("admin.pageDiscardDraft", { id: privacy!.id }, catalog.token);

    const [plain] = await q<{ id: string; version: number }>(
      `select id, version from cms_pages where slug not in ('terms', 'privacy', 'seller-terms', 'rider-terms') order by slug limit 1`,
    );
    const d2 = await ok<AdminPageDetail>("admin.pageSaveDraft", { id: plain!.id, title: "Plain page", bodyMd: "An ordinary page anyone in marketing may publish." }, catalog.token);
    expect(d2.mayPublish).toBe(true);
    const pub = await ok<AdminPageDetail>("admin.pagePublish", { id: plain!.id, expectedVersion: Math.max(1, plain!.version), changeNote: "Marketing update", requiresReaccept: false }, catalog.token);
    expect(pub.hasDraft).toBe(false);
  });
});

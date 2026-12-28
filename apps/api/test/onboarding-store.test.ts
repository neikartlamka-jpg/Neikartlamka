import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { OnboardingState, ShopStore } from "@toumun/contracts";
import { expectError, localityId, newCustomer, newPhone, ok, q, rpc, shop, signIn } from "./helpers";

const BUSINESS = { legalName: "Lamka Traders", displayName: "Lamka Traders", businessType: "individual", pan: "ABCDE1234F", panHolderName: "Test Owner" };

describe("seller onboarding (phase1plan.md 8.1)", () => {
  it("records the seller-terms consent server-side, with its version, and asks for email, district and state", async () => {
    const token = await signIn(newPhone());
    const fresh = await ok<OnboardingState>("onboarding.state", {}, token);
    expect(fresh.termsAccepted).toBe(false);

    // The tick box is enforced by the API, not only the form.
    expectError(await rpc("onboarding.saveBusiness", BUSINESS, token), "BAD_REQUEST");
    const st = await ok<OnboardingState>("onboarding.saveBusiness", { ...BUSINESS, acceptTerms: true, channel: "web" }, token);
    expect(st.status).toBe("draft");
    expect(st.termsAccepted).toBe(true);
    const me = await ok<{ id: string }>("account.me", {}, token);
    const consents = await q<{ notice_version: string; channel: string }>(
      `select notice_version, channel from consents where user_id = $1 and purpose = 'seller_terms'`,
      [me.id],
    );
    expect(consents).toHaveLength(1);
    expect(consents[0]).toMatchObject({ channel: "web" });
    expect(consents[0]!.notice_version).toMatch(/^\d+:\d+$/);

    // Saving again doesn't need (or record) the consent again.
    await ok("onboarding.saveBusiness", BUSINESS, token);
    expect(await q(`select 1 from consents where user_id = $1 and purpose = 'seller_terms'`, [me.id])).toHaveLength(1);

    const shopInput = { name: "Lamka Corner", ownerName: "Test Owner Full", phone: "+919876543210", line1: "Shop 4, Tedim Road", localityId: await localityId(), deliveryRadiusM: 3000, prepMinutes: 20 };
    expectError(await rpc("onboarding.saveShop", shopInput, token), "BAD_REQUEST");
    expectError(await rpc("onboarding.saveShop", { ...shopInput, contactEmail: "not-an-email" }, token), "BAD_REQUEST");
    const saved = await ok<OnboardingState>("onboarding.saveShop", { ...shopInput, contactEmail: "Owner@Example.com" }, token);
    expect(saved.shop).toMatchObject({ contactEmail: "owner@example.com", district: "Churachandpur", state: "Manipur", ownerName: "Test Owner Full" });
    const [seller] = await q<{ contact_email: string }>(`select contact_email from sellers where owner_user_id = $1`, [me.id]);
    expect(seller?.contact_email).toBe("owner@example.com");
    const [store] = await q<{ district: string; state_code: string }>(
      `select st.district, st.state_code from stores st join sellers se on se.id = st.seller_id where se.owner_user_id = $1`,
      [me.id],
    );
    expect(store).toEqual({ district: "Churachandpur", state_code: "MN" });
  });
});

describe("store logo", () => {
  it("is set only from the seller's own upload, can be removed, and shows on the shop page card", async () => {
    const s = await shop(104);
    const [owner] = await q<{ owner_user_id: string }>(`select owner_user_id from sellers where id = $1`, [s.sellerId]);
    const key = `u/${randomUUID()}`;
    const base = { tagline: null, story: null, whatsappPhone: null, coverImageKey: null };

    // Somebody else's upload is refused.
    const stranger = await newCustomer();
    await q(`insert into media (owner_type, uploaded_by, storage_key, mime, status) values ('upload', $1, $2, 'image/webp', 'ready')`, [stranger.userId, key]);
    expectError(await rpc("store.update", { ...base, logoKey: key }, s.token), "BAD_REQUEST");

    const mine = `u/${randomUUID()}`;
    await q(`insert into media (owner_type, uploaded_by, storage_key, mime, status) values ('upload', $1, $2, 'image/webp', 'ready')`, [owner!.owner_user_id, mine]);
    const after = await ok<ShopStore>("store.update", { ...base, logoKey: mine }, s.token);
    expect(after.logoKey).toBe(mine);
    // Omitting logoKey keeps it.
    expect((await ok<ShopStore>("store.update", base, s.token)).logoKey).toBe(mine);

    const [slug] = await q<{ slug: string }>(`select slug from stores where id = $1`, [s.storeId]);
    const page = await ok<{ store: { logoImage: { key: string } | null } }>("catalog.store", { slug: slug!.slug });
    expect(page.store.logoImage?.key).toBe(mine);

    expect((await ok<ShopStore>("store.update", { ...base, logoKey: null }, s.token)).logoKey).toBeNull();
  });
});

describe("rider terms on the first duty", () => {
  it("needs the consent once, records it, then duty toggles freely", async () => {
    const phone = newPhone();
    const token = await signIn(phone);
    await q(`update users set role = 'rider' where phone_number = $1`, [phone]);
    const jobs = await ok<{ termsAccepted: boolean }>("rider.jobs", {}, token);
    expect(jobs.termsAccepted).toBe(false);
    expectError(await rpc("rider.setOnDuty", { onDuty: true }, token), "BAD_REQUEST");
    await ok("rider.setOnDuty", { onDuty: true, acceptTerms: true, channel: "app" }, token);
    expect((await ok<{ termsAccepted: boolean; onDuty: boolean }>("rider.jobs", {}, token))).toMatchObject({ termsAccepted: true, onDuty: true });
    await ok("rider.setOnDuty", { onDuty: false }, token);
    await ok("rider.setOnDuty", { onDuty: true }, token);
    const [c] = await q<{ n: number }>(
      `select count(*)::int as n from consents c join users u on u.id = c.user_id where u.phone_number = $1 and c.purpose = 'rider_terms' and c.channel = 'app'`,
      [phone],
    );
    expect(c!.n).toBe(1);
    // Leave this test rider off duty, so later files only see the riders they put on duty themselves.
    await ok("rider.setOnDuty", { onDuty: false }, token);
  });
});

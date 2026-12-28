import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  AdminAttribute,
  AdminBrandRow,
  AdminCategory,
  BulkJob,
  CatalogProductRow,
  OnboardingState,
  ProductReview,
  ProhibitedRow,
  ReviewQueueRow,
  SellerConsoleView,
  SellerProfile,
  SellerQueueSummary,
  SellerReview,
} from "@toumun/contracts";
import { app } from "../src/app";
import { db } from "../src/db";
import { buildQueuedExports, exportKind } from "../src/lib/exports";
import { gstinValid, namesMatch } from "../src/modules/admin/seller-admin";
import { expectError, localityId, newCustomer, newPhone, ok, q, rpc, shop, signIn, type Shop } from "./helpers";

/**
 * Sellers and catalogue admin (phase2plan.md 4.2, 4.3, section 7): roles, approval queue and checklist, templated
 * reasons, suspend (listings hidden, payouts held), view as seller (read-only, logged), register a seller, category
 * tree, attributes, brands, prohibited keywords, product approval (revisions wait, price/stock don't), second-hand
 * rules and checklist, bulk decisions, hide/restore, add a product for a seller.
 */

type Staff = { token: string; id: string };
async function staff(role: string): Promise<Staff> {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1, name = $2 where phone_number = $3 returning id`, [role, `Test ${role}`, phone]);
  return { token, id: u!.id };
}

type SellerCategory = { id: string; name: string; isSecondHand: boolean; requiresLegalMetrology: boolean; isPhone: boolean };

async function upload(s: { token: string }): Promise<string> {
  const img = await sharp({ create: { width: 500, height: 500, channels: 3, background: "#7a5" } }).jpeg().toBuffer();
  const form = new FormData();
  form.set("file", new File([new Uint8Array(img)], "p.jpg", { type: "image/jpeg" }));
  const r = await app.request("/upload/image", { method: "POST", headers: { authorization: `Bearer ${s.token}` }, body: form });
  expect(r.status, await r.clone().text()).toBe(200);
  return ((await r.json()) as { key: string }).key;
}

async function kyc(token: string, docType: string, sellerId?: string) {
  const img = await sharp({ create: { width: 600, height: 400, channels: 3, background: "#eee" } }).png().toBuffer();
  const form = new FormData();
  form.set("docType", docType);
  form.set("file", new File([new Uint8Array(img)], "doc.png", { type: "image/png" }));
  return app.request(`/upload/kyc${sellerId ? `?sellerId=${sellerId}` : ""}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form });
}

let owner: string;
let admin: Staff;
let catalog: Staff;
let support: Staff;
let finance: Staff;
let s: Shop;
let cats: SellerCategory[];
let plain: SellerCategory;
let usedPhones: SellerCategory;
let usedOther: SellerCategory;
/** When this file started, by the database clock: products it adds to the shared demo shop are archived again afterwards. */
let startedAt: Date;

beforeAll(async () => {
  startedAt = (await q<{ now: Date }>(`select now()`))[0]!.now;
  owner = await signIn("+919800000300");
  [admin, catalog, support, finance] = [await staff("admin"), await staff("catalog"), await staff("support"), await staff("finance")];
  s = await shop(104);
  cats = await ok<SellerCategory[]>("seller.categories", {}, s.token);
  plain = cats.find((c) => !c.isSecondHand && !c.requiresLegalMetrology)!;
  usedPhones = cats.find((c) => c.isSecondHand && c.isPhone)!;
  usedOther = cats.find((c) => c.isSecondHand && !c.isPhone)!;
  expect(plain && usedPhones && usedOther).toBeTruthy();
});

afterAll(async () => {
  // Shop 104 is a shared demo shop: later files pick its cheapest or best-stocked product (an ₹8,000 used phone
  // left live there pushes their COD orders over the limit), so the products added here are taken down again.
  await q(`update products set status = 'archived' where store_id = $1 and created_at >= $2 and status <> 'archived'`, [s.storeId, startedAt]);
});

const newProduct = async (title: string, extra: Record<string, unknown> = {}, submit = true) =>
  ok<{ id: string; slug: string; status: string }>(
    "seller.createProduct",
    { title, categoryId: plain.id, pricePaise: 25_000, mrpPaise: 30_000, onHand: 5, imageKeys: [await upload(s)], submit, ...extra },
    s.token,
  );

describe("roles (phase2plan.md 3)", () => {
  it("sellers.review is admin/superadmin; sellers.view adds support, finance, catalog; catalog.manage is catalog/admin/superadmin", async () => {
    const cases: [string, unknown, Staff[], Staff[]][] = [
      ["admin.sellerAdmin.queue", {}, [support, finance, catalog, admin], []],
      ["admin.sellerAdmin.queueSummary", {}, [support, finance, catalog, admin], []],
      ["admin.sellerAdmin.decide", { id: randomUUID(), decision: "reject", reasons: ["pan_unclear"] }, [], [support, finance, catalog]],
      ["admin.sellerAdmin.suspend", { id: randomUUID(), reason: "Testing roles", confirmName: "x" }, [], [support, finance, catalog]],
      ["admin.catalog.categories", {}, [catalog, admin], [support, finance]],
      ["admin.catalog.reviewQueue", {}, [catalog, admin], [support, finance]],
      ["admin.catalog.decide", { id: randomUUID(), decision: "approve" }, [], [support, finance]],
      ["admin.catalog.saveProhibited", { keyword: "zzz", scope: "all", reason: null }, [], [support, finance]],
    ];
    for (const [path, input, allowed, denied] of cases) {
      for (const who of allowed) expect((await rpc(path, input, who.token)).status, path).toBe(200);
      for (const who of denied) expectError(await rpc(path, input, who.token), "FORBIDDEN");
    }
    // Superadmin (owner) may do everything; a customer nothing.
    expect((await rpc("admin.catalog.categories", {}, owner)).status).toBe(200);
    expectError(await rpc("admin.catalog.categories", {}, (await newCustomer()).token), "FORBIDDEN");
    expectError(await rpc("admin.sellerAdmin.queue", {}), "UNAUTHORIZED");
  });
});

describe("approval checks helpers", () => {
  it("validates GSTIN check digits and matches names loosely", () => {
    expect(gstinValid("27AAPFU0939F1ZV")).toBe(true);
    expect(gstinValid("27AAPFU0939F1ZX")).toBe(false);
    expect(gstinValid("27AAPFU0939F1Z")).toBe(false);
    expect(namesMatch("LALMUANPUII HMAR", "Mrs. Lalmuanpuii Hmar")).toBe(true);
    expect(namesMatch("Lalmuanpuii", "Lalmuanpuii Hmar Stores")).toBe(true);
    expect(namesMatch("John Doe", "Lamka Traders")).toBe(false);
  });
});

describe("register a seller, review, request changes, approve (phase2plan.md 4.2)", () => {
  const phone = newPhone();
  let sellerId: string;

  it("staff fill in the application; the shopkeeper signs in with their phone, accepts the terms and sends it", async () => {
    const input = {
      ownerPhone: phone,
      ownerName: "Thangpi Guite",
      business: { legalName: "Thangpi Guite", displayName: "Guite Stores", businessType: "proprietorship", pan: "ABCPG1234K", panHolderName: "Thangpi Guite", gstEnrolmentNo: "ENR1234567" },
      shop: { name: `Guite Stores ${phone.slice(-4)}`, ownerName: "Thangpi Guite", phone, contactEmail: "guite@example.com", line1: "Shop 2, Tedim Road", localityId: await localityId(), deliveryRadiusM: 3000, prepMinutes: 20 },
      payout: { method: "bank", holderName: "Thangpi Guite", accountNumber: "123456789012", ifsc: "SBIN0001234" },
      note: "Walked into the office",
    };
    expectError(await rpc("admin.sellerAdmin.register", { ...input, business: { ...input.business, gstin: "27AAPFU0939F1ZV" } }, admin.token), "BAD_REQUEST");
    const out = await ok<{ sellerId: string; createdAccount: boolean }>("admin.sellerAdmin.register", input, admin.token);
    expect(out.createdAccount).toBe(true);
    sellerId = out.sellerId;
    const [row] = await q<{ status: string; registered_by: string; pan_last4: string }>(`select status, registered_by, pan_last4 from sellers where id = $1`, [sellerId]);
    expect(row).toMatchObject({ status: "draft", registered_by: admin.id, pan_last4: "234K" });
    expect(await q(`select 1 from audit_logs where action = 'seller.register' and entity_id = $1 and actor_id = $2`, [sellerId, admin.id])).toHaveLength(1);
    // The same phone can't be registered twice.
    expectError(await rpc("admin.sellerAdmin.register", input, admin.token), "CONFLICT");

    // Staff upload the papers; a customer can't upload for someone else's shop.
    const stranger = await newCustomer();
    expect((await kyc(stranger.token, "pan", sellerId)).status).toBe(403);
    for (const d of ["pan", "shop_photo", "owner_photo", "address_proof"]) expect((await kyc(admin.token, d, sellerId)).status).toBe(200);
    expect(await q(`select 1 from audit_logs where action = 'kyc.upload' and entity_id = $1`, [sellerId])).toHaveLength(4);

    // Not in the review queue yet: it is waiting for the seller.
    const summary = await ok<SellerQueueSummary>("admin.sellerAdmin.queueSummary", {}, admin.token);
    expect(summary.awaitingSeller).toBeGreaterThanOrEqual(1);
    const waiting = await ok<{ items: { id: string }[] }>("admin.sellerAdmin.queue", { status: "draft" }, admin.token);
    expect(waiting.items.map((i) => i.id)).toContain(sellerId);

    // The shopkeeper signs in with the same phone: the application is theirs, only the terms are missing.
    const token = await signIn(phone);
    const st = await ok<OnboardingState>("onboarding.state", {}, token);
    expect(st.status).toBe("draft");
    expect(st.termsAccepted).toBe(false);
    expect(st.missing).toEqual(["Agreement to the seller terms"]);
    expectError(await rpc("onboarding.submit", {}, token), "BAD_REQUEST");
    await ok("onboarding.saveBusiness", { ...input.business, pan: undefined, acceptTerms: true, channel: "web" }, token);
    const sent = await ok<OnboardingState>("onboarding.submit", {}, token);
    expect(sent.status).toBe("kyc_pending");
  });

  it("staff choose the delivery area as the seller would: distance, chosen pincodes or chosen localities", async () => {
    const base = async (shop: Record<string, unknown>) => {
      const p = newPhone();
      return {
        ownerPhone: p,
        ownerName: "Lalmuan Tonsing",
        business: { legalName: "Lalmuan Tonsing", displayName: "Tonsing Mart", businessType: "individual", pan: "ABCPT1234K", panHolderName: "Lalmuan Tonsing" },
        shop: { name: `Tonsing Mart ${p.slice(-4)}`, ownerName: "Lalmuan Tonsing", phone: p, contactEmail: "tonsing@example.com", line1: "Shop 9, Tedim Road", localityId: await localityId(), deliveryRadiusM: 2000, prepMinutes: 15, ...shop },
        payout: { method: "upi", holderName: "Lalmuan Tonsing", upiId: "tonsing@okaxis" },
      };
    };
    const area = async (sellerId: string) =>
      (await q<{ delivery_mode: string; delivery_pincodes: string[]; delivery_localities: string[]; delivery_radius_m: number }>(
        `select delivery_mode, delivery_pincodes, delivery_localities, delivery_radius_m from stores where seller_id = $1`,
        [sellerId],
      ))[0];

    // Pincodes: kept once each; the distance stays as the fallback before an address is known.
    const pins = await ok<{ sellerId: string }>("admin.sellerAdmin.register", await base({ deliveryMode: "pincodes", deliveryPincodes: ["795128", "795128", "795006"] }), admin.token);
    expect(await area(pins.sellerId)).toMatchObject({ delivery_mode: "pincodes", delivery_pincodes: ["795128", "795006"], delivery_localities: [], delivery_radius_m: 2000 });
    const [log] = await q<{ after: { deliveryArea: unknown } }>(`select after from audit_logs where action = 'seller.register' and entity_id = $1`, [pins.sellerId]);
    expect(log!.after.deliveryArea).toEqual({ mode: "pincodes", pincodes: ["795128", "795006"] });

    // Localities: spelled as the list spells them; names not on the list are refused.
    const zones = await ok<{ sellerId: string }>("admin.sellerAdmin.register", await base({ deliveryMode: "zones", deliveryLocalities: ["new lamka"] }), admin.token);
    expect(await area(zones.sellerId)).toMatchObject({ delivery_mode: "zones", delivery_pincodes: [], delivery_localities: ["New Lamka"] });
    expectError(await rpc("admin.sellerAdmin.register", await base({ deliveryMode: "zones", deliveryLocalities: ["Nowhere Town"] }), admin.token), "BAD_REQUEST");

    // The same rules as the seller's own form: a mode needs its list; pincodes have 6 digits.
    expectError(await rpc("admin.sellerAdmin.register", await base({ deliveryMode: "pincodes", deliveryPincodes: [] }), admin.token), "BAD_REQUEST");
    expectError(await rpc("admin.sellerAdmin.register", await base({ deliveryMode: "zones" }), admin.token), "BAD_REQUEST");
    expectError(await rpc("admin.sellerAdmin.register", await base({ deliveryMode: "pincodes", deliveryPincodes: ["12345"] }), admin.token), "BAD_REQUEST");

    // No mode: a distance, as before.
    const radius = await ok<{ sellerId: string }>("admin.sellerAdmin.register", await base({}), admin.token);
    expect(await area(radius.sellerId)).toMatchObject({ delivery_mode: "radius", delivery_radius_m: 2000 });
  });

  it("the queue shows papers and the automatic checks; changes ask for the named papers again", async () => {
    const queue = await ok<{ items: { id: string; registeredByStaff: boolean }[] }>("admin.sellerAdmin.queue", {}, support.token);
    expect(queue.items.find((i) => i.id === sellerId)?.registeredByStaff).toBe(true);
    const r = await ok<SellerReview>("admin.sellerAdmin.review", { id: sellerId }, admin.token);
    expect(r.termsAccepted).toBe(true);
    expect(r.registeredBy).toBe("Test admin");
    expect(r.ownerPhoneMasked).not.toContain(phone.slice(3, 9));
    expect(r.documents.map((d) => d.docType).sort()).toEqual(["address_proof", "owner_photo", "pan", "shop_photo"]);
    const byKey = Object.fromEntries(r.checks.map((c) => [c.key, c.state]));
    expect(byKey).toMatchObject({ pan_name: "pass", gstin: "pass", shop_photo: "manual", location: "manual" });
    // No Cashfree Payouts keys in tests: the bank check says so, and a person checks instead.
    expect(r.payout?.verification).toBe("not_configured");
    expect(byKey.bank).toBe("manual");
    expect(r.actions).toEqual(["approve", "request_changes", "reject"]);

    // Approving needs every box ticked.
    expectError(await rpc("admin.sellerAdmin.decide", { id: sellerId, decision: "approve", checklist: { pan_name: true } }, admin.token), "BAD_REQUEST");
    // Request changes needs a reason.
    expectError(await rpc("admin.sellerAdmin.decide", { id: sellerId, decision: "request_changes" }, admin.token), "BAD_REQUEST");
    await ok("admin.sellerAdmin.decide", { id: sellerId, decision: "request_changes", reasons: ["pan_unclear", "location_wrong"], note: "Thanks!" }, admin.token);
    const [after] = await q<{ status: string; review_note: string }>(`select status, review_note from sellers where id = $1`, [sellerId]);
    expect(after!.status).toBe("needs_changes");
    expect(after!.review_note).toContain("PAN card photo is unclear");
    expect(after!.review_note).toContain("Thanks!");
    const token = await signIn(phone);
    const st = await ok<OnboardingState>("onboarding.state", {}, token);
    expect(st.missing).toContain("PAN card (send a new one)");
    const [note] = await q<{ title: string; body: string }>(
      `select title, body from notifications n join sellers se on se.owner_user_id = n.user_id where se.id = $1 and n.channel = 'inapp' order by n.created_at desc limit 1`,
      [sellerId],
    );
    expect(note).toMatchObject({ title: "Your application needs a change" });
    expect(note!.body).toContain("doesn't match the address");

    // The seller sends a new PAN and re-submits; staff approve with the full checklist.
    expect((await kyc(token, "pan")).status).toBe(200);
    await ok("onboarding.submit", {}, token);
    const all = { pan_name: true, gstin: true, bank: true, shop_photo: true, location: true };
    expectError(await rpc("admin.sellerAdmin.decide", { id: sellerId, decision: "approve", checklist: all }, catalog.token), "FORBIDDEN");
    // Two-person rule: the admin who registered the shop can't approve it; someone else (here the owner) does.
    const self = await rpc("admin.sellerAdmin.decide", { id: sellerId, decision: "approve", checklist: all }, admin.token);
    expectError(self, "FORBIDDEN");
    expect(self.message).toBe("Someone else has to approve a shop you registered.");
    expect(await ok("admin.sellerAdmin.decide", { id: sellerId, decision: "approve", checklist: all }, owner)).toEqual({ status: "active" });
    const [u] = await q<{ role: string }>(`select role from users where phone_number = $1`, [phone]);
    expect(u!.role).toContain("seller");
    const [audit] = await q<{ after: { checklist: Record<string, boolean> } }>(
      `select after from audit_logs where action = 'seller.approve' and entity_id = $1`,
      [sellerId],
    );
    expect(audit!.after.checklist).toEqual(all);
    // Deciding again is refused (the status moved on).
    expectError(await rpc("admin.sellerAdmin.decide", { id: sellerId, decision: "reject", reasons: ["pan_unclear"] }, admin.token), "CONFLICT");
  });

  it("refuses to approve when the seller hasn't accepted the terms", async () => {
    const c = await newCustomer();
    const [x] = await q<{ id: string }>(
      `insert into sellers (owner_user_id, legal_name, display_name, business_type, status) values ($1, 'No Terms Traders', 'No Terms', 'individual', 'kyc_pending') returning id`,
      [c.userId],
    );
    const all = { pan_name: true, gstin: true, bank: true, shop_photo: true, location: true };
    const r = await rpc("admin.sellerAdmin.decide", { id: x!.id, decision: "approve", checklist: all }, admin.token);
    expectError(r, "BAD_REQUEST");
    expect(r.message).toContain("terms");
    await ok("admin.sellerAdmin.decide", { id: x!.id, decision: "reject", reasons: ["shop_photo_missing"] }, admin.token);
  });
});

describe("suspend and reactivate (phase2plan.md 4.2)", () => {
  let t: Shop;
  afterAll(async () => {
    await q(`update sellers set status = 'active', suspended_at = null, suspend_reason = null where id = $1`, [t.sellerId]);
  });

  it("needs the shop's name typed; hides listings, holds payouts, tells the seller; reactivation releases the hold", async () => {
    t = await shop(108);
    const slug = (await q<{ slug: string }>(`select slug from products where id = $1`, [t.variants[0]!.productId]))[0]!.slug;
    expect((await rpc("catalog.product", { slug })).status).toBe(200);

    expectError(await rpc("admin.sellerAdmin.suspend", { id: t.sellerId, reason: "Selling fake goods", confirmName: "wrong name" }, admin.token), "BAD_REQUEST");
    const out = await ok<{ status: string; holdId: string }>(
      "admin.sellerAdmin.suspend",
      { id: t.sellerId, reason: "Selling fake goods", confirmName: `  ${t.name.toUpperCase()} ` },
      admin.token,
    );
    expect(out.status).toBe("suspended");
    const [hold] = await q<{ reason: string; released_at: Date | null; created_by: string }>(`select reason, released_at, created_by from payout_holds where id = $1`, [out.holdId]);
    expect(hold).toMatchObject({ released_at: null, created_by: admin.id });
    expect(hold!.reason).toContain("Selling fake goods");
    // Listings are hidden from customers and can't be bought.
    expectError(await rpc("catalog.product", { slug }), "NOT_FOUND");
    const [sel] = await q<{ suspended_at: Date | null; suspend_reason: string }>(`select suspended_at, suspend_reason from sellers where id = $1`, [t.sellerId]);
    expect(sel!.suspended_at).not.toBeNull();
    expect(sel!.suspend_reason).toBe("Selling fake goods");
    const profile = await ok<SellerProfile>("admin.sellerAdmin.profile", { id: t.sellerId }, support.token);
    expect(profile.money.holds.map((h) => h.id)).toContain(out.holdId);
    expect(profile.suspendReason).toBe("Selling fake goods");
    const notes = await q<{ title: string }>(
      `select n.title from notifications n join sellers se on se.owner_user_id = n.user_id where se.id = $1 and n.channel = 'inapp' and n.title = 'Your shop is paused'`,
      [t.sellerId],
    );
    expect(notes.length).toBeGreaterThanOrEqual(1);
    expect(await q(`select 1 from audit_logs where action = 'seller.suspend' and entity_id = $1 and reason = 'Selling fake goods'`, [t.sellerId])).toHaveLength(1);

    const back = await ok<{ status: string; releasedHolds: number }>("admin.sellerAdmin.reactivate", { id: t.sellerId, note: "Checked, goods are genuine" }, admin.token);
    expect(back).toEqual({ status: "active", releasedHolds: 1 });
    expect((await q<{ released_at: Date | null }>(`select released_at from payout_holds where id = $1`, [out.holdId]))[0]!.released_at).not.toBeNull();
    expect((await rpc("catalog.product", { slug })).status).toBe(200);
  });
});

describe("view as seller (phase2plan.md 4.2)", () => {
  it("is read-only and every open is logged", async () => {
    const t = await shop(103);
    const before = await q<{ n: number }>(`select count(*)::int as n from sessions where user_id = (select owner_user_id from sellers where id = $1)`, [t.sellerId]);
    const v = await ok<SellerConsoleView>("admin.sellerAdmin.viewAsSeller", { id: t.sellerId }, support.token);
    expect(v.storeName).toBe(t.name);
    expect(v.products.length).toBeGreaterThan(0);
    const logged = await q<{ actor_id: string }>(`select actor_id from audit_logs where action = 'seller.view_as' and entity_id = $1`, [t.sellerId]);
    expect(logged.map((l) => l.actor_id)).toContain(support.id);
    // No session is created for the seller: support never acts as them.
    const after = await q<{ n: number }>(`select count(*)::int as n from sessions where user_id = (select owner_user_id from sellers where id = $1)`, [t.sellerId]);
    expect(after[0]!.n).toBe(before[0]!.n);
    // Support can look, but not change the shop.
    expectError(await rpc("admin.sellerAdmin.suspend", { id: t.sellerId, reason: "nope nope", confirmName: t.name }, support.token), "FORBIDDEN");
  });
});

describe("category tree, attributes, brands, prohibited keywords (phase2plan.md 4.3)", () => {
  it("adds, edits, moves and reorders categories; keeps second-hand rules consistent", async () => {
    const tree = await ok<AdminCategory[]>("admin.catalog.categories", {}, catalog.token);
    const grocery = tree.find((c) => c.slug === "grocery")!;
    const secondHand = tree.find((c) => c.slug === "second-hand")!;
    const slug = `test-cat-${randomUUID().slice(0, 6)}`;
    const created = await ok<AdminCategory>(
      "admin.catalog.saveCategory",
      { parentId: grocery.id, name: "Test pickles", slug, imageKey: null, defaultHsn: "2001", defaultGstRateBps: 1200, returnWindowDays: 0, requiresLegalMetrology: true, isSecondHand: false, isActive: true },
      catalog.token,
    );
    expect(created).toMatchObject({ parentId: grocery.id, depth: 2, defaultHsn: "2001", defaultGstRateBps: 1200 });
    expectError(
      await rpc("admin.catalog.saveCategory", { parentId: null, name: "Dup", slug, imageKey: null, defaultHsn: null, defaultGstRateBps: 500, returnWindowDays: 7, requiresLegalMetrology: false, isSecondHand: false, isActive: true }, catalog.token),
      "CONFLICT",
    );
    // Move to the top of grocery's children with the button alternative's index.
    const moved = await ok<AdminCategory[]>("admin.catalog.moveCategory", { id: created.id, parentId: grocery.id, index: 0 }, catalog.token);
    const kids = moved.filter((c) => c.parentId === grocery.id).sort((a, b) => a.sort - b.sort);
    expect(kids[0]!.id).toBe(created.id);
    expect(kids.map((k) => k.sort)).toEqual(kids.map((_, i) => i));
    // A category can't go inside itself; moving under Second hand makes it second-hand (no products yet).
    expectError(await rpc("admin.catalog.moveCategory", { id: grocery.id, parentId: created.id, index: 0 }, catalog.token), "BAD_REQUEST");
    const underSh = await ok<AdminCategory[]>("admin.catalog.moveCategory", { id: created.id, parentId: secondHand.id, index: 99 }, catalog.token);
    expect(underSh.find((c) => c.id === created.id)).toMatchObject({ isSecondHand: true, inheritedSecondHand: true, parentId: secondHand.id });
    // A child of a second-hand category can't be switched to "new".
    expectError(
      await rpc("admin.catalog.saveCategory", { ...created, id: created.id, parentId: secondHand.id, isSecondHand: false, imageKey: null }, catalog.token),
      "BAD_REQUEST",
    );
    // Flipping second-hand on a category with products is refused.
    const plainCat = tree.find((c) => c.id === plain.id)!;
    const r = await rpc("admin.catalog.saveCategory", { ...pick(plainCat), isSecondHand: true }, catalog.token);
    expectError(r, "CONFLICT");
    expect(await q(`select 1 from audit_logs where entity_id = $1 and action in ('category.create', 'category.move')`, [created.id])).toHaveLength(3);
    // Products use the plain category, so it can't be deleted; the empty test one can.
    expectError(await rpc("admin.catalog.deleteCategory", { id: plain.id }, catalog.token), "CONFLICT");
    expect(await ok("admin.catalog.deleteCategory", { id: created.id }, catalog.token)).toEqual({ removed: true });
  });

  it("attributes and the details a category asks for", async () => {
    const code = `test_${randomUUID().slice(0, 6).replace(/-/g, "")}`;
    expectError(await rpc("admin.catalog.saveAttribute", { code, name: "Spice level", type: "enum", unit: null, isVariantAxis: false, isFilterable: true, options: ["Mild"] }, catalog.token), "BAD_REQUEST");
    const a = await ok<AdminAttribute>("admin.catalog.saveAttribute", { code, name: "Spice level", type: "enum", unit: null, isVariantAxis: false, isFilterable: true, options: ["Mild", "Hot"] }, catalog.token);
    expect(a.options).toEqual(["Mild", "Hot"]);
    const cat = await ok<AdminCategory>("admin.catalog.setCategoryAttributes", { categoryId: plain.id, items: [{ attributeId: a.id, required: true }] }, catalog.token);
    expect(cat.attributes).toEqual([{ attributeId: a.id, required: true }]);
    const listed = await ok<AdminAttribute[]>("admin.catalog.attributes", {}, catalog.token);
    expect(listed.find((x) => x.id === a.id)?.categoryCount).toBe(1);
    expect(await ok("admin.catalog.removeAttribute", { id: a.id }, catalog.token)).toEqual({ removed: true });
    expect((await ok<AdminCategory[]>("admin.catalog.categories", {}, catalog.token)).find((c) => c.id === plain.id)?.attributes).toEqual([]);
  });

  it("brands: create, logo, likely duplicates", async () => {
    const name = `Lamka Spice ${randomUUID().slice(0, 4)}`;
    const b = await ok<AdminBrandRow>("admin.catalog.createBrand", { name, logoKey: null }, catalog.token);
    expectError(await rpc("admin.catalog.createBrand", { name: name.toUpperCase(), logoKey: null }, catalog.token), "CONFLICT");
    const twin = await ok<AdminBrandRow>("admin.catalog.createBrand", { name: name.replace(" ", "-"), logoKey: null }, catalog.token);
    const page = await ok<{ items: AdminBrandRow[] }>("admin.catalog.brands", { q: "Lamka Spice", duplicatesOnly: true }, catalog.token);
    expect(page.items.find((x) => x.id === b.id)?.lookalikes.map((l) => l.id)).toContain(twin.id);
    // A logo must be the staff member's own upload.
    expectError(await rpc("admin.catalog.setBrandLogo", { id: b.id, logoKey: `u/${randomUUID()}` }, catalog.token), "BAD_REQUEST");
    const key = await upload(catalog);
    expect((await ok<AdminBrandRow>("admin.catalog.setBrandLogo", { id: b.id, logoKey: key }, catalog.token)).logoKey).toBe(key);
    await ok("catalogAdmin.mergeBrands", { fromId: twin.id, intoId: b.id }, catalog.token);
  });
});

describe("product approval (phase2plan.md 4.3, phase1plan.md 9.10)", () => {
  it("edits to a live product wait as a revision with before/after; price and stock don't wait", async () => {
    const p = await newProduct("Bamboo shoot pickle jar");
    await ok("admin.catalog.decide", { id: p.id, decision: "approve" }, catalog.token);
    const live = await ok<{ variants: { id: string; pricePaise: number; mrpPaise: number; onHand: number; sku: string }[]; imageKeys: string[] }>(
      "seller.product",
      { id: p.id },
      s.token,
    );
    const v = live.variants[0]!;
    await ok("seller.saveVariant", { productId: p.id, variantId: v.id, variant: { size: "", colour: "", sku: v.sku, pricePaise: 22_000, mrpPaise: 30_000, onHand: 9 } }, s.token);
    const [pv] = await q<{ price_paise: string; status: string; pending: boolean }>(
      `select v.price_paise, p.status, p.pending_changes is not null as pending from product_variants v join products p on p.id = v.product_id where v.id = $1`,
      [v.id],
    );
    expect(pv).toMatchObject({ price_paise: "22000", status: "active", pending: false });

    await ok(
      "seller.updateProduct",
      { id: p.id, title: "Bamboo shoot pickle, 500 g jar", categoryId: plain.id, description: "Fermented the Lamka way.", imageKeys: [...live.imageKeys, await upload(s)], brand: "" },
      s.token,
    );
    const [still] = await q<{ title: string; status: string }>(`select title, status from products where id = $1`, [p.id]);
    expect(still).toEqual({ title: "Bamboo shoot pickle jar", status: "active" });
    const queue = await ok<{ items: ReviewQueueRow[] }>("admin.catalog.reviewQueue", { kind: "change", q: "Bamboo shoot" }, catalog.token);
    const row = queue.items.find((i) => i.id === p.id)!;
    expect(row.kind).toBe("change");
    expect(row.changed).toEqual(expect.arrayContaining(["title", "description", "photos"]));
    const r = await ok<ProductReview>("admin.catalog.review", { id: p.id }, catalog.token);
    expect(r.current.title).toBe("Bamboo shoot pickle jar");
    expect(r.pending?.title).toBe("Bamboo shoot pickle, 500 g jar");
    expect(r.pending?.imageKeys).toHaveLength(2);

    expectError(await rpc("admin.catalog.decide", { id: p.id, decision: "reject" }, catalog.token), "BAD_REQUEST");
    expect(await ok("admin.catalog.decide", { id: p.id, decision: "approve" }, catalog.token)).toEqual({ status: "active", hasPendingChanges: false });
    expect((await q<{ title: string }>(`select title from products where id = $1`, [p.id]))[0]!.title).toBe("Bamboo shoot pickle, 500 g jar");
    expectError(await rpc("admin.catalog.decide", { id: p.id, decision: "approve" }, catalog.token), "CONFLICT");
    const [log] = await q<{ actor_id: string }>(`select actor_id from audit_logs where action = 'product.edit.approve' and entity_id = $1`, [p.id]);
    expect(log!.actor_id).toBe(catalog.id);
  });

  it("prohibited keywords flag products for review; bulk approve leaves flagged ones for one-by-one review", async () => {
    const kw = await ok<ProhibitedRow>("admin.catalog.saveProhibited", { keyword: "Uranium", scope: "all", reason: "Radioactive" }, catalog.token);
    expect(kw.keyword).toBe("uranium");
    expectError(await rpc("admin.catalog.saveProhibited", { keyword: "uranium", scope: "all", reason: null }, catalog.token), "CONFLICT");
    expectError(await rpc("admin.catalog.saveProhibited", { keyword: "a.*b", scope: "all", reason: null }, catalog.token), "BAD_REQUEST");
    const flagged = await newProduct("Uranium glass bead necklace");
    const clean1 = await newProduct("Handwoven puan shawl blue");
    const clean2 = await newProduct("Handwoven puan shawl red");
    const r = await ok<ProductReview>("admin.catalog.review", { id: flagged.id }, catalog.token);
    expect(r.flags).toEqual([{ keyword: "uranium", scope: "all", reason: "Radioactive", field: "title" }]);
    const list = await ok<{ items: CatalogProductRow[]; counts: Record<string, number> }>("admin.catalog.products", { filter: "flagged", q: "uranium" }, catalog.token);
    expect(list.items.map((i) => i.id)).toEqual([flagged.id]);
    const rows = await ok<ProhibitedRow[]>("admin.catalog.prohibited", {}, catalog.token);
    expect(rows.find((x) => x.id === kw.id)?.matches).toBe(1);

    const job = await ok<BulkJob>("admin.catalog.bulkDecide", { ids: [flagged.id, clean1.id, clean2.id], decision: "approve" }, catalog.token);
    expect(job).toMatchObject({ total: 3, state: "running" });
    let st = job;
    for (let i = 0; i < 100 && st.state !== "done"; i++) {
      await new Promise((res) => setTimeout(res, 50));
      st = await ok<BulkJob>("admin.catalog.bulkStatus", { jobId: job.jobId }, catalog.token);
    }
    expect(st).toMatchObject({ state: "done", done: 3 });
    expect(st.skipped.map((x) => x.id)).toEqual([flagged.id]);
    const statuses = await q<{ id: string; status: string }>(`select id, status from products where id = any($1::uuid[])`, [[flagged.id, clean1.id, clean2.id]]);
    expect(Object.fromEntries(statuses.map((x) => [x.id, x.status]))).toEqual({ [flagged.id]: "pending_review", [clean1.id]: "active", [clean2.id]: "active" });
    // A person can still decide the flagged one.
    await ok("admin.catalog.decide", { id: flagged.id, decision: "reject", reason: "Not allowed on NEIKart" }, catalog.token);
    expect(await ok("admin.catalog.removeProhibited", { id: kw.id }, catalog.token)).toEqual({ removed: true });
  });

  it("hide with a reason takes a product off the site; restore puts it back", async () => {
    const p = await newProduct("Puan bag to hide");
    await ok("admin.catalog.decide", { id: p.id, decision: "approve" }, catalog.token);
    expect((await rpc("catalog.product", { slug: p.slug })).status).toBe(200);
    expectError(await rpc("admin.catalog.hide", { id: p.id, reason: "" }, catalog.token), "BAD_REQUEST");
    expect(await ok("admin.catalog.hide", { id: p.id, reason: "Looks like a counterfeit brand." }, catalog.token)).toEqual({ status: "rejected" });
    expectError(await rpc("catalog.product", { slug: p.slug }), "NOT_FOUND");
    const seen = await ok<{ rejectReason: string | null }>("seller.product", { id: p.id }, s.token);
    expect(seen.rejectReason).toBe("Looks like a counterfeit brand.");
    expect(await ok("admin.catalog.restore", { id: p.id }, catalog.token)).toEqual({ status: "active" });
    expect((await rpc("catalog.product", { slug: p.slug })).status).toBe(200);
    expect(await q(`select 1 from audit_logs where entity_id = $1 and action in ('product.hide', 'product.restore')`, [p.id])).toHaveLength(2);
  });
});

describe("second-hand listings (phase2plan.md 4.3 and 7)", () => {
  const used = (imei = "") => ({
    condition: "good",
    conditionNote: "Small scratch on the back, battery holds a day.",
    priceWhenNewPaise: 1_500_000,
    hasBillAndBox: true,
    ownershipDeclared: true,
    usedAge: "2 years",
    warrantyLeft: "",
    imei,
  });

  it("a second-hand item can't be listed in a normal category; a new item can't be listed as second-hand without the condition fields", async () => {
    const photos = [await upload(s), await upload(s), await upload(s)];
    const base = { pricePaise: 800_000, mrpPaise: 900_000, onHand: 1, imageKeys: photos, submit: true };
    expectError(await rpc("seller.createProduct", { ...base, title: "Used phone in grocery", categoryId: plain.id, secondHand: used("490154203237518") }, s.token), "BAD_REQUEST");
    expectError(await rpc("seller.createProduct", { ...base, title: "New item as used", categoryId: usedOther.id }, s.token), "BAD_REQUEST");
    // The same rules hold when staff add a product for a seller.
    const staffBase = { storeId: s.storeId, imageKeys: [await upload(admin), await upload(admin), await upload(admin)], variants: [{ pricePaise: 50_000, mrpPaise: 60_000, onHand: 1 }], note: "Shop asked by phone" };
    expectError(await rpc("admin.catalog.saveProduct", { ...staffBase, title: "Used sofa", categoryId: plain.id, secondHand: used() }, admin.token), "BAD_REQUEST");
    expectError(await rpc("admin.catalog.saveProduct", { ...staffBase, title: "New sofa", categoryId: usedOther.id }, admin.token), "BAD_REQUEST");
    // Missing condition note is refused by the form rules too.
    expectError(await rpc("seller.createProduct", { ...base, title: "Used chair", categoryId: usedOther.id, secondHand: { ...used(), conditionNote: "ok" } }, s.token), "BAD_REQUEST");
  });

  it("the approval checklist must be ticked; bulk approval skips second-hand listings", async () => {
    const photos = [await upload(s), await upload(s), await upload(s)];
    const p = await ok<{ id: string }>(
      "seller.createProduct",
      { title: "Redmi Note 12, used", categoryId: usedPhones.id, pricePaise: 800_000, mrpPaise: 900_000, onHand: 1, imageKeys: photos, secondHand: used("490154203237518"), submit: true },
      s.token,
    );
    const r = await ok<ProductReview>("admin.catalog.review", { id: p.id }, catalog.token);
    expect(r.isSecondHand && r.isPhone).toBe(true);
    expect(Object.fromEntries(r.secondHandChecks.map((c) => [c.key, c.state]))).toEqual({
      actual_photos: "manual",
      condition_stated: "manual",
      not_prohibited: "pass",
      ownership: "pass",
      imei: "pass",
    });
    expect(JSON.stringify(r)).not.toContain("490154203237518");
    const queue = await ok<{ counts: { second_hand: number } }>("admin.catalog.reviewQueue", {}, catalog.token);
    expect(queue.counts.second_hand).toBeGreaterThanOrEqual(1);

    const job = await ok<BulkJob>("admin.catalog.bulkDecide", { ids: [p.id], decision: "approve" }, catalog.token);
    let st = job;
    for (let i = 0; i < 100 && st.state !== "done"; i++) {
      await new Promise((res) => setTimeout(res, 50));
      st = await ok<BulkJob>("admin.catalog.bulkStatus", { jobId: job.jobId }, catalog.token);
    }
    expect(st.skipped[0]?.message).toContain("checklist");
    expectError(await rpc("admin.catalog.decide", { id: p.id, decision: "approve", checklist: { actual_photos: true } }, catalog.token), "BAD_REQUEST");
    const all = { actual_photos: true, condition_stated: true, not_prohibited: true, ownership: true, imei: true };
    expect((await ok<{ status: string }>("admin.catalog.decide", { id: p.id, decision: "approve", checklist: all }, catalog.token)).status).toBe("active");
  });

  it("a listing matching the second-hand prohibited list can't be approved", async () => {
    const photos = [await upload(s), await upload(s), await upload(s)];
    const p = await ok<{ id: string }>(
      "seller.createProduct",
      { title: "Used helmet, full face", categoryId: usedOther.id, pricePaise: 80_000, mrpPaise: 90_000, onHand: 1, imageKeys: photos, secondHand: used(), submit: true },
      s.token,
    );
    const r = await ok<ProductReview>("admin.catalog.review", { id: p.id }, catalog.token);
    expect(r.secondHandChecks.find((c) => c.key === "not_prohibited")?.state).toBe("fail");
    expect(r.flags.map((f) => f.keyword)).toContain("helmet");
    const all = { actual_photos: true, condition_stated: true, not_prohibited: true, ownership: true, imei: true };
    expectError(await rpc("admin.catalog.decide", { id: p.id, decision: "approve", checklist: all }, catalog.token), "BAD_REQUEST");
    await ok("admin.catalog.decide", { id: p.id, decision: "reject", reason: "Helmets can't be sold second-hand." }, catalog.token);
  });
});

describe("add or edit a product for a seller (phase2plan.md 4.3)", () => {
  it("goes live at once, is logged with the reason, and the seller is told", async () => {
    const keys = [await upload(catalog)];
    expectError(
      await rpc("admin.catalog.saveProduct", { storeId: s.storeId, title: "Bamboo tray", categoryId: plain.id, imageKeys: [`u/${randomUUID()}`], variants: [{ pricePaise: 50_000, mrpPaise: 60_000, onHand: 3 }], note: "Shop asked by phone" }, catalog.token),
      "BAD_REQUEST",
    );
    const out = await ok<{ id: string; status: string }>(
      "admin.catalog.saveProduct",
      { storeId: s.storeId, title: "Bamboo tray, large", categoryId: plain.id, brand: "Lamka Crafts", imageKeys: keys, specs: [{ key: "Material", value: "Bamboo" }], variants: [{ size: "Large", pricePaise: 50_000, mrpPaise: 60_000, onHand: 3 }, { size: "Small", pricePaise: 30_000, mrpPaise: 35_000, onHand: 4 }], note: "Shop asked by phone" },
      catalog.token,
    );
    expect(out.status).toBe("active");
    const form = await ok<{ variants: { id: string; size: string; onHand: number }[]; brand: string }>("admin.catalog.productForm", { id: out.id }, catalog.token);
    expect(form.brand).toBe("Lamka Crafts");
    expect(form.variants.map((v) => v.size)).toEqual(["Large", "Small"]);
    // Edit: drop "Small", change stock of "Large".
    const large = form.variants.find((v) => v.size === "Large")!;
    await ok(
      "admin.catalog.saveProduct",
      { id: out.id, storeId: s.storeId, title: "Bamboo tray, large", categoryId: plain.id, brand: "Lamka Crafts", imageKeys: keys, variants: [{ id: large.id, size: "Large", pricePaise: 48_000, mrpPaise: 60_000, onHand: 7 }], note: "Price corrected" },
      catalog.token,
    );
    const after = await ok<{ variants: { size: string; onHand: number; pricePaise: number }[] }>("admin.catalog.productForm", { id: out.id }, catalog.token);
    expect(after.variants).toEqual([expect.objectContaining({ size: "Large", onHand: 7, pricePaise: 48_000 })]);
    expect(await q(`select 1 from audit_logs where entity_id = $1 and action in ('product.staff_create', 'product.staff_edit')`, [out.id])).toHaveLength(2);
    const told = await q(
      `select 1 from notifications n join sellers se on se.owner_user_id = n.user_id where se.id = $1 and n.channel = 'inapp' and n.title in ('NEIKart added a product', 'NEIKart updated a product') and n.body like '%Bamboo tray%'`,
      [s.sellerId],
    );
    expect(told).toHaveLength(2);
    // Another shop's product can't be edited through this shop.
    const other = await shop(105);
    expectError(
      await rpc("admin.catalog.saveProduct", { id: out.id, storeId: other.storeId, title: "x x x", categoryId: plain.id, imageKeys: keys, variants: [{ pricePaise: 100, mrpPaise: 100, onHand: 0 }], note: "nope" }, catalog.token),
      "BAD_REQUEST",
    );
  });
});

describe("dashboard summaries", () => {
  it("counts what waits", async () => {
    const c = await ok<{ newProducts: number; changes: number; secondHand: number; flagged: number }>("admin.catalog.queueSummary", {}, catalog.token);
    expect(c.newProducts).toBeGreaterThanOrEqual(0);
    const sel = await ok<SellerQueueSummary>("admin.sellerAdmin.queueSummary", {}, finance.token);
    expect(sel.underReview).toBeGreaterThanOrEqual(0);
  });
});

function pick(c: AdminCategory) {
  return {
    id: c.id,
    parentId: c.parentId,
    name: c.name,
    slug: c.slug,
    imageKey: c.imageKey,
    defaultHsn: c.defaultHsn,
    defaultGstRateBps: c.defaultGstRateBps,
    returnWindowDays: c.returnWindowDays,
    requiresLegalMetrology: c.requiresLegalMetrology,
    isSecondHand: c.isSecondHand,
    isActive: c.isActive,
  };
}

describe("follow-ups (25 Dec): downloads, payment fee, keywords, undo, test shops", () => {
  it("sellers and products lists download as CSV / Excel / PDF; owner phones are masked unless the role may see them", async () => {
    const kinds = async (t: string) => (await ok<{ kind: string }[]>("admin.exports.kinds", {}, t)).map((k) => k.kind);
    // Downloads need exports.create as well (support, finance, admin; not catalog staff).
    expect(await kinds(support.token)).toContain("sellers");
    expect(await kinds(support.token)).not.toContain("products");
    expect(await kinds(admin.token)).toEqual(expect.arrayContaining(["sellers", "products"]));
    expectError(await rpc("admin.exports.create", { kind: "products", format: "csv", params: {} }, support.token), "FORBIDDEN");

    const sellers = exportKind("sellers")!;
    const params = { q: s.name, sort: "joined", view: "x" };
    const parsed = sellers.params!.parse(params) as Record<string, unknown>;
    expect(parsed).toEqual({ q: s.name });
    const phoneCol = sellers.columns.find((c) => c.header === "Owner phone")!;
    const masked = await sellers.rows(db, parsed, { userId: catalog.id, role: "catalog", revealPii: false });
    expect(masked.length).toBeGreaterThan(0);
    expect(String(phoneCol.value(masked[0]!))).toMatch(/^•+\d{4}$/);
    const shown = await sellers.rows(db, parsed, { userId: support.id, role: "support", revealPii: true });
    expect(phoneCol.value(shown[0]!)).toBe(s.phone);
    // Status filter in the client's words; a stray value is ignored rather than failing the file.
    expect(sellers.params!.parse({ status: "nonsense" })).toEqual({});

    // The whole way through: queued, built, ready; the audit entry says personal data was shown.
    const job = await ok<{ id: string }>("admin.exports.create", { kind: "sellers", format: "csv", params: { q: s.name } }, support.token);
    await buildQueuedExports(db, 20);
    const [row] = await q<{ status: string; row_count: number }>(`select status, row_count from exports where id = $1`, [job.id]);
    expect(row).toMatchObject({ status: "ready" });
    expect(row!.row_count).toBeGreaterThan(0);
    const [a] = await q<{ after: { personalDataShown?: boolean } }>(`select after from audit_logs where action = 'export.create' and entity_id = $1`, [job.id]);
    expect(a!.after.personalDataShown).toBe(true);

    const p = await newProduct("Export check bamboo basket");
    const products = exportKind("products")!;
    const pRows = await products.rows(db, products.params!.parse({ q: "Export check bamboo", filter: "waiting" }) as Record<string, unknown>, { userId: catalog.id, role: "catalog", revealPii: false });
    expect(pRows.map((r) => (r as { id: string }).id)).toEqual([p.id]);
    const status = products.columns.find((c) => c.header === "Status")!;
    expect(status.value(pRows[0]!)).toBe("New, to review");
    const pj = await ok<{ id: string }>("admin.exports.create", { kind: "products", format: "xlsx", params: { q: "Export check bamboo" } }, admin.token);
    await buildQueuedExports(db, 20);
    expect((await q<{ status: string }>(`select status from exports where id = $1`, [pj.id]))[0]!.status).toBe("ready");
    await ok("admin.catalog.decide", { id: p.id, decision: "reject", reason: "Test product, not for sale." }, catalog.token);
  });

  it("the seller page shows what came off the shop's sales, with the payment fee + GST and today's rate", async () => {
    const v = s.variants.find((x) => x.available > 2) ?? s.variants[0]!;
    const before = (await ok<SellerProfile>("admin.sellerAdmin.profile", { id: s.sellerId }, finance.token)).money.deductions;
    expect(before.currentPaymentFeeBps).toBe(200);
    const c = await newCustomer();
    const placed = await ok<{ orderId: string }>("checkout.place", { lines: [{ variantId: v.id, qty: 1 }], paymentMethod: "online", addressId: c.addressId, idempotencyKey: randomUUID() }, c.token);
    await ok("checkout.simulatePayment", { orderId: placed.orderId, outcome: "success" }, c.token);
    const [so] = await q<{ payment_fee_paise: string; gst_on_payment_fee_paise: string; commission_paise: string }>(
      `select payment_fee_paise, gst_on_payment_fee_paise, commission_paise from seller_orders where order_id = $1`,
      [placed.orderId],
    );
    expect(Number(so!.payment_fee_paise)).toBeGreaterThan(0);
    const after = (await ok<SellerProfile>("admin.sellerAdmin.profile", { id: s.sellerId }, finance.token)).money.deductions;
    expect(after.paymentFeePaise - before.paymentFeePaise).toBe(Number(so!.payment_fee_paise));
    expect(after.gstOnPaymentFeePaise - before.gstOnPaymentFeePaise).toBe(Number(so!.gst_on_payment_fee_paise));
    expect(after.commissionPaise - before.commissionPaise).toBe(Number(so!.commission_paise));
    expect(after.paymentFeeRateBps).toBe(200);
  });

  it("one keyword covers plurals and spacing; a near-duplicate is refused", async () => {
    const sh = await ok<ProhibitedRow[]>("admin.catalog.prohibited", {}, catalog.token);
    const words = sh.filter((k) => k.scope === "second_hand").map((k) => k.keyword);
    for (const dup of ["helmets", "medicines", "simcard", "undergarments"]) expect(words).not.toContain(dup);
    for (const one of ["helmet", "medicine", "sim card", "undergarment"]) expect(words).toContain(one);
    const clash = await rpc("admin.catalog.saveProhibited", { keyword: "SIM-cards", scope: "second_hand", reason: null }, catalog.token);
    expectError(clash, "CONFLICT");
    expect(JSON.stringify(clash.body)).toContain("sim card");
    // The same word in the other list is fine.
    const kw = await ok<ProhibitedRow>("admin.catalog.saveProhibited", { keyword: "Plutonium rod", scope: "all", reason: "Radioactive" }, catalog.token);
    const p = await newProduct("Two plutonium-rods for display");
    const r = await ok<ProductReview>("admin.catalog.review", { id: p.id }, catalog.token);
    expect(r.flags.map((f) => f.keyword)).toEqual(["plutonium rod"]);
    await ok("admin.catalog.decide", { id: p.id, decision: "reject", reason: "Not allowed on NEIKart" }, catalog.token);
    await ok("admin.catalog.removeProhibited", { id: kw.id }, catalog.token);
  });

  it("Undo right after Hide puts a product back exactly as it was, for the same person only", async () => {
    // A new product waiting for approval: Undo leaves it waiting (it is not published).
    const fresh = await newProduct("Undo check new lamp");
    await ok("admin.catalog.hide", { id: fresh.id, reason: "Wrong category for now." }, catalog.token);
    expectError(await rpc("admin.catalog.restore", { id: fresh.id, undo: true }, admin.token), "CONFLICT");
    expect(await ok("admin.catalog.restore", { id: fresh.id, undo: true }, catalog.token)).toEqual({ status: "pending_review" });
    expect((await q<{ status: string; reject_reason: string | null }>(`select status, reject_reason from products where id = $1`, [fresh.id]))[0]).toEqual({ status: "pending_review", reject_reason: null });
    // Only once: a second Undo is too late.
    await ok("admin.catalog.hide", { id: fresh.id, reason: "Hidden again." }, catalog.token);
    await ok("admin.catalog.restore", { id: fresh.id, undo: true }, catalog.token);
    expectError(await rpc("admin.catalog.restore", { id: fresh.id, undo: true }, catalog.token), "CONFLICT");

    // A live product with the seller's change waiting: Undo puts it back on sale with the change still waiting.
    const live = await newProduct("Undo check live lamp");
    await ok("admin.catalog.decide", { id: live.id, decision: "approve" }, catalog.token);
    const form = await ok<{ title: string; categoryId: string; description: string; imageKeys: string[] }>("seller.product", { id: live.id }, s.token);
    await ok("seller.updateProduct", { id: live.id, title: "Undo check live lamp, brass", categoryId: form.categoryId, description: "Now in brass.", imageKeys: form.imageKeys, submit: true }, s.token);
    await ok("admin.catalog.hide", { id: live.id, reason: "Checking the brand." }, catalog.token);
    expect(await ok("admin.catalog.restore", { id: live.id, undo: true }, catalog.token)).toEqual({ status: "active" });
    const [row] = await q<{ status: string; title: string; pending: string | null }>(`select status, title, pending_changes->>'title' as pending from products where id = $1`, [live.id]);
    expect(row).toEqual({ status: "active", title: "Undo check live lamp", pending: "Undo check live lamp, brass" });
    expect(await q(`select 1 from audit_logs where entity_id = $1 and action = 'product.restore' and after->>'undo' = 'true'`, [live.id])).toHaveLength(1);
    await ok("admin.catalog.decide", { id: live.id, decision: "reject", reason: "Test product, not for sale." }, catalog.token);
  });

  it("shops owned by test accounts stay out of the approval queues and their counts, but can be searched for", async () => {
    // A seeded shop stands in for an e2e application for this test.
    const [pending] = await q<{ id: string; owner_user_id: string; display_name: string; status: string }>(
      `select se.id, se.owner_user_id, se.display_name, se.status from sellers se join users u on u.id = se.owner_user_id where u.phone_number = '+919800000106'`,
    );
    expect(pending).toBeTruthy();
    await q(`update sellers set status = 'kyc_pending' where id = $1`, [pending!.id]);
    const before = await ok<SellerQueueSummary>("admin.sellerAdmin.queueSummary", {}, admin.token);
    await q(`update users set is_test_user = true where id = $1`, [pending!.owner_user_id]);
    try {
      const after = await ok<SellerQueueSummary>("admin.sellerAdmin.queueSummary", {}, admin.token);
      expect(after.underReview).toBe(before.underReview - 1);
      const queue = await ok<{ items: { id: string }[]; counts: { kyc_pending: number } }>("admin.sellerAdmin.queue", {}, admin.token);
      expect(queue.items.map((i) => i.id)).not.toContain(pending!.id);
      const list = await ok<{ items: { id: string }[]; counts: Record<string, number> }>("admin.sellers", {}, admin.token);
      expect(list.items.map((i) => i.id)).not.toContain(pending!.id);
      expect(list.counts.kyc_pending).toBe(after.underReview);
      const found = await ok<{ items: { id: string }[] }>("admin.sellers", { q: pending!.display_name }, admin.token);
      expect(found.items.map((i) => i.id)).toContain(pending!.id);
    } finally {
      await q(`update users set is_test_user = false where id = $1`, [pending!.owner_user_id]);
      await q(`update sellers set status = $2 where id = $1`, [pending!.id, pending!.status]);
    }
  });
});

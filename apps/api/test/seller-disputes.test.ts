import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import type { MyTicket, SellerCaseDetail, SellerCaseRow, StaffInvite } from "@toumun/contracts";
import { app } from "../src/app";
import { shopClock } from "../src/modules/seller/disputes";
import { expectError, newCustomer, newPhone, ok, place, q, rpc, shop, signIn, type Customer, type Shop, stepUpDone } from "./helpers";

type List = { items: SellerCaseRow[]; counts: { disputesOpen: number; needsReply: number; mineOpen: number } };

let support: string;
let a: Shop;
let b: Shop;

async function staffToken(role: string) {
  const phone = newPhone();
  const token = await signIn(phone);
  await q(`update users set role = $1, name = $2 where phone_number = $3`, [role, `Test ${role}`, phone]);
  return token;
}

async function hire(owner: Shop, role: "packer" | "catalog" | "manager") {
  const phone = newPhone();
  await stepUpDone(owner.token);
  await ok<StaffInvite>("staff.invite", { phone, role }, owner.token);
  const t = await signIn(phone);
  await ok("staff.me", {}, t);
  return t;
}

/** An order at shop `s` with a dispute opened by support. */
async function dispute(s: Shop, c?: Customer) {
  const cust = c ?? (await newCustomer());
  const o = await place(cust, [{ variantId: s.variants[0]!.id, qty: 1 }], "cod");
  const soId = o.sellerOrderIds[0]!;
  const d = await ok<{ id: string; ticketNo: string }>(
    "admin.care.openDispute",
    { sellerOrderId: soId, subject: "Item arrived damaged", message: "The customer says the item arrived broken. Shop, please reply." },
    support,
  );
  return { ...d, soId, customer: cust };
}

async function photo(token: string, ticketId: string) {
  const img = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#022A6D" } }).png().toBuffer();
  const form = new FormData();
  form.set("ticketId", ticketId);
  form.set("file", new File([new Uint8Array(img)], "packed.png", { type: "image/png" }));
  return app.request("/upload/dispute-photo", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form });
}

beforeAll(async () => {
  support = await staffToken("support");
  [a, b] = [await shop(101), await shop(102)];
});

describe("seller disputes: the shop's side of the thread", () => {
  it("lists the shop's disputes with the reply-by clock, and the shop replies with a photo", async () => {
    const d = await dispute(a);
    const list = await ok<List>("seller.disputes.list", { tab: "disputes", show: "open" }, a.token);
    const row = list.items.find((x) => x.id === d.id)!;
    expect(row).toBeTruthy();
    expect(row.needsReply).toBe(true);
    expect(row.clock).toBe("ack");
    expect(row.minutesLeft).toBeGreaterThan(23 * 60);
    expect(row.order?.sellerOrderId).toBe(d.soId);
    expect(list.counts.needsReply).toBeGreaterThanOrEqual(1);

    // An internal staff note never reaches the shop.
    await ok("admin.care.message", { id: d.id, body: "Internal: the shop has had three of these this month.", internal: true }, support);
    const before = await ok<SellerCaseDetail>("seller.disputes.detail", { id: d.id }, a.token);
    expect(before.messages.map((m) => m.authorRole)).toEqual(["staff"]);
    expect(before.canReply).toBe(true);
    expect(before.canAttach).toBe(true);

    const up = await photo(a.token, d.id);
    expect(up.status).toBe(200);
    const { mediaId } = (await up.json()) as { mediaId: string };
    // Uploaded but not sent yet: not in the thread, for the shop or for support.
    expect((await ok<SellerCaseDetail>("seller.disputes.detail", { id: d.id }, a.token)).messages.flatMap((m) => m.photos)).toEqual([]);
    const adminBefore = await ok<{ messages: { photos: { id: string }[] }[] }>("admin.care.detail", { id: d.id }, support);
    expect(adminBefore.messages.flatMap((m) => m.photos.map((p) => p.id))).not.toContain(mediaId);

    const after = await ok<SellerCaseDetail>(
      "seller.disputes.reply",
      { id: d.id, message: "We packed it in bubble wrap; photo of the parcel attached.", mediaIds: [mediaId] },
      a.token,
    );
    const mine = after.messages.at(-1)!;
    expect(mine.authorRole).toBe("seller");
    expect(mine.mine).toBe(true);
    expect(mine.photos.map((p) => p.id)).toEqual([mediaId]);
    expect(after.needsReply).toBe(false);
    expect(after.clock).toBe("resolve");
    // The same photo can't be sent twice.
    expectError(await rpc("seller.disputes.reply", { id: d.id, message: "Again", mediaIds: [mediaId] }, a.token), "BAD_REQUEST");

    // Support sees the reply and the photo on it; the customer sees the reply and is told.
    const adminAfter = await ok<{ messages: { authorRole: string; photos: { id: string }[] }[] }>("admin.care.detail", { id: d.id }, support);
    expect(adminAfter.messages.at(-1)!.authorRole).toBe("seller");
    expect(adminAfter.messages.at(-1)!.photos.map((p) => p.id)).toEqual([mediaId]);
    const cust = await ok<MyTicket[]>("support.tickets", {}, d.customer.token);
    expect(cust.find((x) => x.id === d.id)!.messages.some((m) => m.body.includes("bubble wrap"))).toBe(true);
    const [n] = await q<{ n: number }>(`select count(*)::int as n from notifications where user_id = $1 and title like 'The shop replied%'`, [d.customer.userId]);
    expect(n!.n).toBe(1);

    // Audited, without the message text.
    const [log] = await q<{ actor_role: string; after: { photos: number } }>(
      `select actor_role, after from audit_logs where entity_id = $1 and action = 'dispute.shop_reply'`,
      [d.id],
    );
    expect(log!.actor_role).toBe("seller:owner");
    expect(log!.after).toEqual({ photos: 1 });

    // Decided: no more replies or photos.
    await ok("admin.care.action", { id: d.id, action: "resolve", outcome: "seller_wins", note: "Packed well; courier damage claim filed." }, support);
    const done = await ok<SellerCaseDetail>("seller.disputes.detail", { id: d.id }, a.token);
    expect(done.canReply).toBe(false);
    expect(done.clock).toBeNull();
    expect(done.outcome).toMatch(/^Decided for the shop/);
    expectError(await rpc("seller.disputes.reply", { id: d.id, message: "One more thing" }, a.token), "BAD_REQUEST");
    expect((await photo(a.token, d.id)).status).toBe(409);
    expect((await ok<List>("seller.disputes.list", { tab: "disputes", show: "done" }, a.token)).items.some((x) => x.id === d.id)).toBe(true);
    expect((await ok<List>("seller.disputes.list", { tab: "disputes", show: "open" }, a.token)).items.some((x) => x.id === d.id)).toBe(false);
  });

  it("keeps each shop's disputes to itself (tenant isolation)", async () => {
    const d = await dispute(a);
    const listB = await ok<List>("seller.disputes.list", { tab: "disputes", show: "all" }, b.token);
    expect(listB.items.some((x) => x.id === d.id)).toBe(false);
    expectError(await rpc("seller.disputes.detail", { id: d.id }, b.token), "NOT_FOUND");
    expectError(await rpc("seller.disputes.reply", { id: d.id, message: "Not our order" }, b.token), "NOT_FOUND");
    expect((await photo(b.token, d.id)).status).toBe(404);
    // Neither may a customer, or another customer's ticket be read as "mine".
    const other = await newCustomer();
    expectError(await rpc("seller.disputes.list", { tab: "disputes" }, other.token), "FORBIDDEN");
    const [{ n }] = (await q<{ n: number }>(`select count(*)::int as n from ticket_messages where ticket_id = $1 and author_role = 'seller'`, [d.id])) as [{ n: number }];
    expect(n).toBe(0);
  });

  it("follows the shop role: order staff yes, catalogue staff no", async () => {
    const d = await dispute(a);
    const packer = await hire(a, "packer");
    const catalog = await hire(a, "catalog");
    expect((await ok<List>("seller.disputes.list", {}, packer)).items.some((x) => x.id === d.id)).toBe(true);
    const r = await ok<SellerCaseDetail>("seller.disputes.reply", { id: d.id, message: "Packer here: it left sealed." }, packer);
    expect(r.messages.at(-1)!.authorName).toBeTruthy();
    expectError(await rpc("seller.disputes.list", {}, catalog), "FORBIDDEN");
    expectError(await rpc("seller.disputes.detail", { id: d.id }, catalog), "NOT_FOUND");
    expectError(await rpc("seller.disputes.reply", { id: d.id, message: "Catalogue here" }, catalog), "NOT_FOUND");
    // Catalogue staff still follow their own questions to NEIKart.
    const own = await ok<{ id: string }>("support.report", { topic: "product", message: "Why was my product listing not approved yet?" }, catalog);
    const mine = await ok<List>("seller.disputes.list", { tab: "mine", show: "all" }, catalog);
    expect(mine.items.map((x) => x.id)).toEqual([own.id]);
    expect(mine.counts.disputesOpen).toBe(0);
    expect((await photo(catalog, d.id)).status).toBe(404);
    // The customer-side ticket list doesn't leak it to catalogue staff either.
    const cat = await ok<MyTicket[]>("support.tickets", {}, catalog);
    expect(cat.some((x) => x.id === d.id)).toBe(false);
    expectError(await rpc("support.reply", { id: d.id, message: "Via the customer route" }, catalog), "NOT_FOUND");
  });

  it("shows the member's own questions to NEIKart and lets them reply", async () => {
    const t = await ok<{ id: string }>("support.report", { topic: "account", message: "How do I change the bank account for payouts?", page: "/help" }, a.token);
    const mine = await ok<List>("seller.disputes.list", { tab: "mine", show: "open" }, a.token);
    const row = mine.items.find((x) => x.id === t.id)!;
    expect(row.kind).toBe("help");
    expect(row.needsReply).toBe(false);
    expect(row.order).toBeNull();
    expect(mine.counts.mineOpen).toBeGreaterThanOrEqual(1);
    // Not visible to other members of the same shop: it's this person's own ticket.
    const manager = await hire(a, "manager");
    expectError(await rpc("seller.disputes.detail", { id: t.id }, manager), "NOT_FOUND");
    const r = await ok<SellerCaseDetail>("seller.disputes.reply", { id: t.id, message: "Adding: it's an SBI account." }, a.token);
    expect(r.messages.at(-1)!.authorRole).toBe("customer");
    expect(r.messages.at(-1)!.mine).toBe(true);
    expectError(await rpc("seller.disputes.reply", { id: t.id, message: "x" }, a.token), "BAD_REQUEST");
  });

  it("points the shop's notifications at the dispute page", async () => {
    const d = await dispute(b);
    const [n] = await q<{ href: string }>(
      `select n.href from notifications n join sellers se on se.owner_user_id = n.user_id where se.id = $1 and n.title like $2 order by n.created_at desc limit 1`,
      [b.sellerId, `Dispute ${d.ticketNo}%`],
    );
    expect(n!.href).toBe(`/disputes/${d.id}`);
  });
});

describe("shopClock", () => {
  const now = Date.parse("2026-12-25T10:00:00Z");
  const base = {
    kind: "dispute" as const,
    status: "open" as const,
    acknowledge_by: new Date("2026-12-26T10:00:00Z"),
    resolve_by: new Date("2026-12-28T10:00:00Z"),
    acknowledged_at: null,
  };
  it("runs reply-by until the shop answers, then the decision clock", () => {
    expect(shopClock({ ...base, shop_replied: false }, now)).toEqual({ clock: "ack", dueAt: "2026-12-26T10:00:00.000Z", minutesLeft: 1440 });
    expect(shopClock({ ...base, shop_replied: true }, now)).toMatchObject({ clock: "resolve", minutesLeft: 4320 });
    expect(shopClock({ ...base, status: "resolved", shop_replied: true }, now)).toEqual({ clock: null, dueAt: null, minutesLeft: null });
  });
  it("uses support's clock for the member's own tickets", () => {
    expect(shopClock({ ...base, kind: "help", shop_replied: false }, now)).toMatchObject({ clock: "ack" });
    expect(shopClock({ ...base, kind: "help", status: "acknowledged", shop_replied: false }, now)).toMatchObject({ clock: "resolve" });
  });
});

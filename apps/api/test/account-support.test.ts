import { afterAll, describe, expect, it } from "vitest";
import type { AccountSettings, AdminTicketDetail, InAppNotification, MyCoupon, MyOrderPayments, MyReview, MyTicket } from "@toumun/contracts";
import { drainQueuedNotifications, expectBooksAndStockConsistent, expectError, newCustomer, ok, place, q, rpc, shop, signIn } from "./helpers";

const ADMIN_PHONE = "+919800000300";
type List = { items: InAppNotification[]; unread: number };

describe("notification centre", () => {
  afterAll(expectBooksAndStockConsistent);

  it("an order placed and accepted shows in the bell; email copies are queued and sent after commit", async () => {
    const s = await shop(102);
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer();
    await ok("account.updateSettings", { email: `bell-${Date.now()}@example.com` }, c.token);
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");

    let list = await ok<List>("notifications.list", {}, c.token);
    expect(list.items[0]).toMatchObject({ templateCode: "order.placed", href: `/orders/${o.orderId}`, readAt: null });
    expect(list.unread).toBe(1);

    await ok("seller.orderAction", { id: o.sellerOrderIds[0], action: "accept" }, s.token);
    list = await ok<List>("notifications.list", {}, c.token);
    expect(list.items.map((n) => n.templateCode)).toContain("order.accepted");
    expect((await ok<{ unread: number }>("notifications.unreadCount", {}, c.token)).unread).toBe(2);

    const queued = await q(`select id from notifications where user_id = $1 and channel = 'email' and status = 'queued' and template_code = 'order.accepted'`, [c.userId]);
    expect(queued).toHaveLength(1);
    await drainQueuedNotifications();
    const after = await q<{ status: string }>(`select status from notifications where id = $1`, [queued[0]!.id]);
    expect(after[0]!.status).toBe("sent");

    // Mark one, then all.
    const first = list.items.find((n) => n.templateCode === "order.accepted")!;
    expect((await ok<{ unread: number }>("notifications.markRead", { ids: [first.id] }, c.token)).unread).toBe(1);
    expect((await ok<{ unread: number }>("notifications.markAllRead", {}, c.token)).unread).toBe(0);
    expect((await ok<List>("notifications.list", { unreadOnly: true }, c.token)).items).toHaveLength(0);
  });

  it("a customer can't read or mark someone else's notifications", async () => {
    const a = await newCustomer();
    const b = await newCustomer();
    await q(`insert into notifications (user_id, channel, template_code, title, body, status) values ($1, 'inapp', 'test', 'Hi', 'Body', 'sent')`, [a.userId]);
    const [row] = await q<{ id: string }>(`select id from notifications where user_id = $1 and template_code = 'test'`, [a.userId]);
    expect((await ok<List>("notifications.list", {}, b.token)).items).toHaveLength(0);
    await ok("notifications.markRead", { ids: [row!.id] }, b.token);
    const [still] = await q<{ read_at: Date | null }>(`select read_at from notifications where id = $1`, [row!.id]);
    expect(still!.read_at).toBeNull();
  });

  it("email order updates can be turned off; WhatsApp needs the feature flag", async () => {
    const c = await newCustomer();
    let s = await ok<AccountSettings>("account.settings", {}, c.token);
    expect(s).toMatchObject({ emailOrderUpdates: true, whatsappOrderUpdates: false, whatsappAvailable: false, deletionRequest: null });
    s = await ok<AccountSettings>("account.updateSettings", { emailOrderUpdates: false, marketingOptIn: true, name: "Settings Person" }, c.token);
    expect(s).toMatchObject({ emailOrderUpdates: false, marketingOptIn: true, name: "Settings Person" });
    expectError(await rpc("account.updateSettings", { whatsappOrderUpdates: true }, c.token), "BAD_REQUEST");

    await q(`insert into feature_flags (key, enabled) values ('whatsapp_order_updates', true) on conflict (key) do update set enabled = true`);
    try {
      s = await ok<AccountSettings>("account.updateSettings", { whatsappOrderUpdates: true }, c.token);
      expect(s).toMatchObject({ whatsappAvailable: true, whatsappOrderUpdates: true });
    } finally {
      await q(`update feature_flags set enabled = false where key = 'whatsapp_order_updates'`);
    }
    expect((await ok<AccountSettings>("account.settings", {}, c.token)).whatsappOrderUpdates).toBe(false);
  });

  it("an email already used by another account is refused", async () => {
    const a = await newCustomer();
    const b = await newCustomer();
    const email = `taken-${Date.now()}@example.com`;
    await ok("account.updateSettings", { email }, a.token);
    expectError(await rpc("account.updateSettings", { email }, b.token), "CONFLICT");
    // Removing an email already on the account needs a step-up code.
    const { devCode } = await ok<{ devCode: string }>("account.stepUpStart", { purpose: "email" }, a.token);
    expect((await ok<AccountSettings>("account.updateSettings", { email: "", stepUpCode: devCode }, a.token)).email).toBeNull();
  });
});

describe("account pages", () => {
  afterAll(expectBooksAndStockConsistent);

  it("coupons respect first-order-only and per-user limits", async () => {
    const c = await newCustomer();
    const before = await ok<MyCoupon[]>("account.coupons", {}, c.token);
    expect(before.map((x) => x.code)).toContain("FIRSTFREE");
    expect(before.every((x) => x.summary.length > 0 && x.usesLeft > 0)).toBe(true);

    const s = await shop(104);
    const v = s.variants.find((x) => x.available >= 3)!;
    await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const after = await ok<MyCoupon[]>("account.coupons", {}, c.token);
    expect(after.map((x) => x.code)).not.toContain("FIRSTFREE");

    // Use up a coupon's per-user limit directly and it disappears.
    const [cp] = await q<{ id: string; code: string; limit_per_user: number }>(`select id, code, limit_per_user from coupons where code = 'PUAN10'`);
    if (cp) {
      const [order] = await q<{ id: string }>(`select id from orders where user_id = $1 limit 1`, [c.userId]);
      await q(`insert into coupon_redemptions (coupon_id, user_id, order_id, discount_paise) values ($1, $2, $3, 0)`, [cp.id, c.userId, order!.id]);
      if (cp.limit_per_user === 1) expect((await ok<MyCoupon[]>("account.coupons", {}, c.token)).map((x) => x.code)).not.toContain("PUAN10");
      else expect((await ok<MyCoupon[]>("account.coupons", {}, c.token)).find((x) => x.code === "PUAN10")?.usesLeft).toBe(cp.limit_per_user - 1);
    }
  });

  it("payments list every order with its attempts; refunds and returns are the customer's own", async () => {
    const s = await shop(105);
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "online");
    await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
    const pays = await ok<MyOrderPayments[]>("account.payments", {}, c.token);
    expect(pays[0]).toMatchObject({ orderId: o.orderId, method: "online", status: "paid", totalPaise: o.totalPaise });
    expect(pays[0]!.attempts[0]).toMatchObject({ status: "captured", amountPaise: o.totalPaise });

    // The shop rejects it: a refund is queued and shows with its amount.
    await ok("seller.orderAction", { id: o.sellerOrderIds[0], action: "reject", reason: "Out of stock today" }, s.token);
    const r = await ok<{ items: { amountPaise: number; status: string; note: string }[]; pendingPaise: number }>("account.refunds", {}, c.token);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]!.amountPaise).toBeGreaterThan(0);
    expect(r.pendingPaise).toBe(r.items[0]!.amountPaise);

    const other = await newCustomer();
    expect((await ok<{ items: unknown[] }>("account.refunds", {}, other.token)).items).toHaveLength(0);
    expect(await ok("account.payments", {}, other.token)).toEqual([]);
    expect(await ok("account.returns", {}, other.token)).toEqual([]);
  });

  it("reviews: list, edit and delete only my own, and ratings follow", async () => {
    const s = await shop(103);
    const v = s.variants[0]!;
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");
    const [item] = await q<{ id: string }>(`select id from order_items where seller_order_id = $1`, [o.sellerOrderIds[0]]);
    const [rv] = await q<{ id: string }>(
      `insert into reviews (product_id, order_item_id, user_id, author_name, rating, body) values ($1, $2, $3, 'Test', 2, 'Meh') returning id`,
      [v.productId, item!.id, c.userId],
    );
    const mine = await ok<MyReview[]>("account.reviews", {}, c.token);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: rv!.id, rating: 2, product: { id: v.productId } });

    const stranger = await newCustomer();
    expectError(await rpc("account.updateReview", { id: rv!.id, rating: 5, body: "Hacked" }, stranger.token), "NOT_FOUND");
    expectError(await rpc("account.deleteReview", { id: rv!.id }, stranger.token), "NOT_FOUND");

    const edited = await ok<MyReview>("account.updateReview", { id: rv!.id, rating: 5, body: "Lovely after all" }, c.token);
    expect(edited).toMatchObject({ rating: 5, body: "Lovely after all" });
    const [p] = await q<{ rating_count: number }>(`select rating_count from products where id = $1`, [v.productId]);
    expect(p!.rating_count).toBeGreaterThanOrEqual(1);

    await ok("account.deleteReview", { id: rv!.id }, c.token);
    expect(await ok("account.reviews", {}, c.token)).toEqual([]);
  });
});

describe("report a problem", () => {
  it("opens a ticket with a number, lists it for the customer, and the admin moves it along", async () => {
    const s = await shop(106);
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "cod");

    const t = await ok<{ id: string; ticketNo: string }>("support.report", { topic: "order", orderId: o.orderId, message: "The rice bag was torn when it arrived." }, c.token);
    expect(t.ticketNo).toMatch(/^T-\d{6}-[A-Z2-9]{4}$/);
    const [msg] = await q<{ body: string }>(`select body from ticket_messages where ticket_id = $1`, [t.id]);
    expect(msg!.body).toContain("torn");

    const mine = await ok<MyTicket[]>("support.tickets", {}, c.token);
    expect(mine[0]).toMatchObject({ ticketNo: t.ticketNo, status: "open", order: { id: o.orderId } });

    // Someone else's order can't be attached; someone else sees nothing.
    const other = await newCustomer();
    expectError(await rpc("support.report", { topic: "order", orderId: o.orderId, message: "Not my order at all, really." }, other.token), "NOT_FOUND");
    expect(await ok("support.tickets", {}, other.token)).toEqual([]);
    expectError(await rpc("support.reply", { id: t.id, message: "sneaky" }, other.token), "NOT_FOUND");

    const admin = await signIn(ADMIN_PHONE);
    const list = await ok<{ items: { id: string }[]; counts: Record<string, number> }>("admin.supportTickets", { status: "open" }, admin);
    expect(list.items.map((x) => x.id)).toContain(t.id);
    let d = await ok<AdminTicketDetail>("admin.supportTicketUpdate", { id: t.id, status: "acknowledged", message: "Sorry! We're sending a new bag today." }, admin);
    expect(d.status).toBe("acknowledged");
    d = await ok<AdminTicketDetail>("admin.supportTicketUpdate", { id: t.id, message: "Called the shop", internal: true }, admin);
    expect(d.messages.filter((m) => m.isInternal)).toHaveLength(1);
    d = await ok<AdminTicketDetail>("admin.supportTicketUpdate", { id: t.id, status: "resolved" }, admin);
    expect(d.status).toBe("resolved");

    const seen = (await ok<MyTicket[]>("support.tickets", {}, c.token))[0]!;
    expect(seen.messages.map((m) => m.body)).toEqual(["The rice bag was torn when it arrived.", "Sorry! We're sending a new bag today."]);
    expect(seen.messages[1]!.fromSupport).toBe(true);
    const bell = await ok<List>("notifications.list", {}, c.token);
    expect(bell.items.some((n) => n.templateCode === "support.update")).toBe(true);

    // Replying to a resolved ticket reopens it; closed is final for the customer.
    expect((await ok<MyTicket>("support.reply", { id: t.id, message: "Still not here" }, c.token)).status).toBe("open");
    await ok("admin.supportTicketUpdate", { id: t.id, status: "closed" }, admin);
    expectError(await rpc("support.reply", { id: t.id, message: "Hello?" }, c.token), "BAD_REQUEST");
    const audit = await q(`select 1 from audit_logs where entity_type = 'support_ticket' and entity_id = $1`, [t.id]);
    expect(audit.length).toBeGreaterThanOrEqual(3);
  });

  it("a deletion request opens one grievance ticket and shows in settings", async () => {
    const c = await newCustomer();
    expectError(await rpc("account.requestDeletion", { reason: "Moving away" }, c.token), "FORBIDDEN");
    const { devCode } = await ok<{ devCode: string }>("account.stepUpStart", { purpose: "delete" }, c.token);
    const a = await ok<{ ticketNo: string }>("account.requestDeletion", { reason: "Moving away", stepUpCode: devCode }, c.token);
    const b = await ok<{ ticketNo: string }>("account.requestDeletion", {}, c.token);
    expect(b.ticketNo).toBe(a.ticketNo);
    const s = await ok<AccountSettings>("account.settings", {}, c.token);
    expect(s.deletionRequest?.ticketNo).toBe(a.ticketNo);
    const [t] = await q<{ kind: string }>(`select kind from support_tickets where ticket_no = $1`, [a.ticketNo]);
    expect(t!.kind).toBe("grievance");
  });
});

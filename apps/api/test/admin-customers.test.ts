import { beforeAll, describe, expect, it } from "vitest";
import type { AdminCareRow, AdminCustomerDetail, AdminDataRequestRow, AdminDisputeDetail, CareQueue, MyTicket } from "@toumun/contracts";
import { db } from "../src/db";
import { buildQueuedExports } from "../src/lib/exports";
import { notTestOrder } from "../src/lib/test-users";
import { careClock, slaMet } from "../src/modules/admin/care";
import { confirmWordFor, maskIp } from "../src/modules/admin/customers";
import { sql } from "drizzle-orm";
import { expectError, idemKey, newCustomer, newPhone, ok, place, q, rpc, shop, signIn, type Customer } from "./helpers";

/** A fresh staff member with exactly these roles. */
async function staff(role: string): Promise<{ token: string; id: string }> {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1, name = $2 where phone_number = $3 returning id`, [role, `Test ${role}`, phone]);
  return { token, id: u!.id };
}

type Quote = { cod: { allowed: boolean; reason: string | null } };

let support: { token: string; id: string };
let finance: { token: string; id: string };
let catalog: { token: string; id: string };
let admin: { token: string; id: string };

beforeAll(async () => {
  [support, finance, catalog, admin] = [await staff("support"), await staff("finance"), await staff("catalog"), await staff("admin")];
});

async function namedCustomer(name: string): Promise<Customer> {
  const c = await newCustomer();
  await q(`update users set name = $1 where id = $2`, [name, c.userId]);
  return c;
}

async function anyVariant(): Promise<string> {
  const s = await shop(101);
  return [...s.variants].sort((a, b) => b.available - a.available)[0]!.id;
}

describe("permissions (phase2plan.md 3: support = care.manage + customers.view; customers.manage = admin/owner)", () => {
  it("lets each role do exactly its part", async () => {
    const c = await newCustomer();
    for (const t of [support, finance, admin]) await ok("admin.customer.detail", { id: c.userId }, t.token);
    expectError(await rpc("admin.customer.detail", { id: c.userId }, catalog.token), "FORBIDDEN");
    expectError(await rpc("admin.customer.detail", { id: c.userId }, c.token), "FORBIDDEN");

    for (const t of [support, finance, catalog]) {
      expectError(await rpc("admin.customer.setCodBlock", { id: c.userId, blocked: true, reason: "Refused twice" }, t.token), "FORBIDDEN");
      expectError(await rpc("admin.dataRequests.list", {}, t.token), "FORBIDDEN");
    }
    for (const t of [support, admin]) {
      await ok("admin.care.list", { kind: "grievance" }, t.token);
      await ok("admin.reviewModeration.keywords", {}, t.token);
    }
    for (const t of [finance, catalog]) expectError(await rpc("admin.care.list", { kind: "dispute" }, t.token), "FORBIDDEN");
    await ok("admin.dataRequests.list", {}, admin.token);
  });

  it("validates input and refuses unknown ids", async () => {
    expectError(await rpc("admin.customer.setCodBlock", { id: admin.id, blocked: true, reason: "x" }, admin.token), "BAD_REQUEST");
    expectError(await rpc("admin.customer.detail", { id: "018f4e2a-7c1b-7000-8000-000000000001" }, admin.token), "NOT_FOUND");
    expectError(await rpc("admin.reviewModeration.addKeyword", { keyword: "<script>" }, admin.token), "BAD_REQUEST");
  });
});

describe("customer search and profile", () => {
  it("finds a customer by order number and masks personal data", async () => {
    const c = await namedCustomer("Search Target Lalrin");
    const o = await place(c, [{ variantId: await anyVariant(), qty: 1 }], "cod");
    const list = await ok<{ items: { id: string; phone: string | null }[] }>("admin.customers", { q: o.orderNo }, support.token);
    expect(list.items.map((x) => x.id)).toEqual([c.userId]);
    expect(list.items[0]!.phone).toMatch(/^•+\d{4}$/);
    const byPhone = await ok<{ items: { id: string }[] }>("admin.customers", { q: c.phone.slice(-8) }, support.token);
    expect(byPhone.items.map((x) => x.id)).toContain(c.userId);

    const d = await ok<AdminCustomerDetail>("admin.customer.detail", { id: c.userId }, support.token);
    expect(d.name).toBe("Search Target Lalrin");
    expect(d.phoneMasked).toBe(`••••••${c.phone.slice(-4)}`);
    expect(JSON.stringify(d)).not.toContain(c.phone.slice(-8));
    expect(d.orders[0]!.orderNo).toBe(o.orderNo);
    expect(d.addresses).toHaveLength(1);
    expect(d.addresses[0]!.lineMasked).not.toContain("House 1");
    expect(d.sessions.length).toBeGreaterThan(0);
    expect(d.confirmWord).toBe("Search Target Lalrin");
  });

  it("logs a Reveal and returns the real number", async () => {
    const c = await newCustomer();
    const r = await ok<{ value: string }>("admin.reveal", { entityType: "customer", entityId: c.userId, field: "phone" }, support.token);
    expect(r.value).toBe(c.phone);
    const [log] = await q<{ action: string; actor_id: string; after: { field: string } }>(
      `select action, actor_id, after from audit_logs where entity_type = 'customer' and entity_id = $1 and action = 'pii.reveal'`,
      [c.userId],
    );
    expect(log).toMatchObject({ action: "pii.reveal", actor_id: support.id, after: { field: "phone" } });
    const [{ n }] = (await q<{ n: number }>(`select count(*)::int as n from audit_logs where after::text like $1`, [`%${c.phone.slice(-8)}%`])) as [{ n: number }];
    expect(n).toBe(0);
    expectError(await rpc("admin.reveal", { entityType: "customer", entityId: c.userId, field: "phone" }, catalog.token), "FORBIDDEN");
  });

  it("filters test users and keeps them out of report queries", async () => {
    const c = await newCustomer();
    await place(c, [{ variantId: await anyVariant(), qty: 1 }], "cod");
    await ok("admin.customer.setTestUser", { id: c.userId, isTest: true, reason: "Staff phone" }, admin.token);
    const list = await ok<{ items: { id: string; isTestUser: boolean }[] }>("admin.customers", { filter: "test", pageSize: 100 }, admin.token);
    expect(list.items.find((x) => x.id === c.userId)?.isTestUser).toBe(true);
    const counted = await db.execute<{ n: number }>(sql`select count(*)::int as n from orders o where o.user_id = ${c.userId} and ${notTestOrder("o")}`);
    expect(counted.rows[0]!.n).toBe(0);
    await ok("admin.customer.setTestUser", { id: c.userId, isTest: false }, admin.token);
    const again = await db.execute<{ n: number }>(sql`select count(*)::int as n from orders o where o.user_id = ${c.userId} and ${notTestOrder("o")}`);
    expect(again.rows[0]!.n).toBe(1);
    expect(() => notTestOrder("o; drop table users")).toThrow();
  });
});

describe("COD block is enforced at checkout", () => {
  it("refuses cash on delivery while blocked, at once, and allows it again after unblocking", async () => {
    const c = await newCustomer();
    const variantId = await anyVariant();
    const quote = () => ok<Quote>("checkout.quote", { lines: [{ variantId, qty: 1 }], paymentMethod: "cod", addressId: c.addressId }, c.token);
    expect((await quote()).cod.allowed).toBe(true);

    expectError(await rpc("admin.customer.setCodBlock", { id: c.userId, blocked: true, reason: "x" }, admin.token), "BAD_REQUEST");
    await ok("admin.customer.setCodBlock", { id: c.userId, blocked: true, reason: "Refused two deliveries" }, admin.token);
    // Same session (its cookie cache still says not blocked): the block applies on the next call.
    expect((await quote()).cod.allowed).toBe(false);
    const placed = await rpc("checkout.place", { lines: [{ variantId, qty: 1 }], paymentMethod: "cod", addressId: c.addressId, idempotencyKey: idemKey() }, c.token);
    expectError(placed, "BAD_REQUEST");
    expect(placed.message).toMatch(/Cash on delivery is off/);
    // Paying online still works.
    await place(c, [{ variantId, qty: 1 }], "online");

    const [log] = await q<{ reason: string }>(`select reason from audit_logs where entity_id = $1 and action = 'customer.cod_block'`, [c.userId]);
    expect(log!.reason).toBe("Refused two deliveries");
    const d = await ok<AdminCustomerDetail>("admin.customer.detail", { id: c.userId }, support.token);
    expect(d).toMatchObject({ codBlocked: true, codBlockReason: "Refused two deliveries" });

    await ok("admin.customer.setCodBlock", { id: c.userId, blocked: false, reason: "Paid the shop back" }, admin.token);
    expect((await quote()).cod.allowed).toBe(true);
  });
});

describe("blocking an account", () => {
  it("needs the typed name, signs the customer out everywhere, and stops sign-in and orders", async () => {
    const c = await namedCustomer("Blocked Person Test");
    const variantId = await anyVariant();
    expectError(await rpc("admin.customer.setBlock", { id: c.userId, blocked: true, reason: "Abusive to riders", confirm: "wrong" }, admin.token), "BAD_REQUEST");
    expectError(await rpc("admin.customer.setBlock", { id: admin.id, blocked: true, reason: "Self", confirm: "Test admin" }, admin.token), "BAD_REQUEST");
    expectError(await rpc("admin.customer.setBlock", { id: support.id, blocked: true, reason: "Staff", confirm: "Test support" }, admin.token), "BAD_REQUEST");

    const r = await ok<{ banned: boolean; sessionsRevoked: number }>(
      "admin.customer.setBlock",
      { id: c.userId, blocked: true, reason: "Abusive to riders", confirm: "blocked person test" },
      admin.token,
    );
    expect(r).toMatchObject({ banned: true });
    expect(r.sessionsRevoked).toBeGreaterThanOrEqual(1);
    expect(await q(`select 1 from sessions where user_id = $1`, [c.userId])).toHaveLength(0);

    const order = await rpc("checkout.place", { lines: [{ variantId, qty: 1 }], paymentMethod: "online", addressId: c.addressId, idempotencyKey: idemKey() }, c.token);
    expect([401, 403]).toContain(order.status);

    // A new OTP sign-in is refused for a banned account.
    await expect(signInFresh(c.phone)).rejects.toThrow();

    await ok("admin.customer.setBlock", { id: c.userId, blocked: false, reason: "Apologised" }, admin.token);
    // In real life more than 30 seconds pass before they try again (one code per number every 30 s).
    const { otpCodeUsed } = await import("../src/lib/otp-guard");
    await otpCodeUsed(c.phone);
    const token = await signInFresh(c.phone);
    await ok("account.me", {}, token);
  });

  it("revokes one session or all of them, with a reason", async () => {
    const c = await newCustomer();
    const [s] = await q<{ id: string }>(`select id from sessions where user_id = $1 limit 1`, [c.userId]);
    expectError(await rpc("admin.customer.revokeSessions", { id: c.userId, reason: "Lost phone" }, support.token), "FORBIDDEN");
    const r = await ok<{ revoked: number }>("admin.customer.revokeSessions", { id: c.userId, sessionId: s!.id, reason: "Lost phone" }, admin.token);
    expect(r.revoked).toBe(1);
    expectError(await rpc("admin.customer.revokeSessions", { id: c.userId, sessionId: s!.id, reason: "Again" }, admin.token), "NOT_FOUND");
  });
});

/** Sign in again without the helper's token cache (which would hand back the revoked token). */
async function signInFresh(phone: string): Promise<string> {
  const { app } = await import("../src/app");
  const { devOtpOutbox } = await import("@toumun/auth/server");
  const headers = { "content-type": "application/json", origin: "http://localhost:3000", "x-forwarded-for": `10.200.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` };
  const sent = await app.request("/api/auth/phone-number/send-otp", { method: "POST", headers, body: JSON.stringify({ phoneNumber: phone }) });
  if (sent.status !== 200) throw new Error(`send-otp ${sent.status}`);
  const code = devOtpOutbox.get(phone)?.code;
  const v = await app.request("/api/auth/phone-number/verify", { method: "POST", headers, body: JSON.stringify({ phoneNumber: phone, code, acceptTerms: true }) });
  const json = (await v.json()) as { token?: string };
  if (v.status !== 200 || !json.token) throw new Error(`verify ${v.status}`);
  return json.token;
}

describe("data requests (DPDP)", () => {
  it("the customer's own 'Delete my account' lands in the admin queue with a 30-day due date", async () => {
    const c = await newCustomer();
    const { devCode } = await ok<{ devCode: string }>("account.stepUpStart", { purpose: "delete" }, c.token);
    await ok("account.requestDeletion", { reason: "Moving away", stepUpCode: devCode }, c.token);
    const list = await ok<{ items: AdminDataRequestRow[] }>("admin.dataRequests.list", { kind: "deletion", status: "open" }, admin.token);
    const row = list.items.find((x) => x.customer?.id === c.userId)!;
    expect(row).toMatchObject({ kind: "deletion", status: "open", source: "app", overdue: false });
    const days = (new Date(row.dueAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
  });

  it("export: builds a private personal-data file through the exports registry", async () => {
    const c = await namedCustomer("Export Person");
    await place(c, [{ variantId: await anyVariant(), qty: 1 }], "cod");
    const r = await ok<AdminDataRequestRow>("admin.dataRequests.create", { userId: c.userId, kind: "export", source: "email", details: "Asked by email for a copy" }, admin.token);
    expectError(await rpc("admin.dataRequests.create", { userId: c.userId, kind: "export", details: "Twice" }, admin.token), "CONFLICT");
    expectError(await rpc("admin.dataRequests.complete", { id: r.id, note: "Sent" }, admin.token), "BAD_REQUEST");
    const made = await ok<AdminDataRequestRow>("admin.dataRequests.makeExport", { id: r.id, format: "csv" }, admin.token);
    expect(made.status).toBe("in_progress");
    expect(made.exportId).toBeTruthy();
    await buildQueuedExports(db, 20);
    const [e] = await q<{ status: string; kind: string; row_count: number; storage_key: string }>(`select status, kind, row_count, storage_key from exports where id = $1`, [made.exportId]);
    expect(e).toMatchObject({ status: "ready", kind: "customer_personal_data" });
    expect(e!.row_count).toBeGreaterThan(5);
    expect(e!.storage_key).toMatch(/^exports\//);
    const link = await ok<{ url: string }>("admin.exports.download", { id: made.exportId }, admin.token);
    expect(link.url).toMatch(/exp=\d+&sig=/);
    const done = await ok<AdminDataRequestRow>("admin.dataRequests.complete", { id: r.id, note: "File emailed to the customer" }, admin.token);
    expect(done).toMatchObject({ status: "completed", resolution: "File emailed to the customer" });
    expect(done.completedAt).toBeTruthy();
  });

  it("correction: changes the name and email, audited", async () => {
    const c = await namedCustomer("Lalnun Misspelt");
    const r = await ok<AdminDataRequestRow>("admin.dataRequests.create", { userId: c.userId, kind: "correction", details: "My name is spelt wrong" }, admin.token);
    const email = `fixed${Date.now()}@neikart.test`;
    const done = await ok<AdminDataRequestRow>("admin.dataRequests.correct", { id: r.id, name: "Lalnunpuii", email, note: "Checked by phone" }, admin.token);
    expect(done.status).toBe("completed");
    const [u] = await q<{ name: string; email: string; email_verified: boolean }>(`select name, email, email_verified from users where id = $1`, [c.userId]);
    expect(u).toMatchObject({ name: "Lalnunpuii", email, email_verified: false });
    const [log] = await q<{ before: { name: string }; after: { name: string } }>(`select before, after from audit_logs where entity_id = $1 and action = 'customer.correct'`, [c.userId]);
    expect(log).toMatchObject({ before: { name: "Lalnun Misspelt" }, after: { name: "Lalnunpuii" } });
  });

  it("reject needs a reason and tells the customer", async () => {
    const c = await newCustomer();
    const r = await ok<AdminDataRequestRow>("admin.dataRequests.create", { userId: c.userId, kind: "correction", details: "Change my order history" }, admin.token);
    expectError(await rpc("admin.dataRequests.update", { id: r.id, action: "reject" }, admin.token), "BAD_REQUEST");
    const out = await ok<AdminDataRequestRow>("admin.dataRequests.update", { id: r.id, action: "reject", note: "Order records can't be changed" }, admin.token);
    expect(out.status).toBe("rejected");
    const [n] = await q<{ body: string }>(`select body from notifications where user_id = $1 and template_code = 'account.privacy'`, [c.userId]);
    expect(n!.body).toContain("Order records can't be changed");
  });

  it("deletion: anonymises personal data but keeps orders, payments and the ledger", async () => {
    const c = await namedCustomer("Erase Me Please");
    const o = await place(c, [{ variantId: await anyVariant(), qty: 1 }], "cod");
    const r = await ok<AdminDataRequestRow>("admin.dataRequests.create", { userId: c.userId, kind: "deletion", source: "email", details: "Delete everything" }, admin.token);

    // Orders on the way block the erasure.
    expectError(await rpc("admin.dataRequests.erase", { id: r.id, confirm: "Erase Me Please", note: "Verified" }, admin.token), "CONFLICT");
    // Delivered (packing takes the held unit off the shelf, as the real flow does), so the reserved-stock check holds.
    await q(
      `update inventory i set on_hand = i.on_hand - oi.qty, reserved = i.reserved - oi.qty
         from order_items oi where oi.seller_order_id = any($1::uuid[]) and i.variant_id = oi.variant_id`,
      [o.sellerOrderIds],
    );
    await q(`update seller_orders set status = 'delivered', delivered_at = now() where order_id = $1`, [o.orderId]);
    const ledgerBefore = await q(`select count(*)::int as n from journal_entries where ref_id = any($1::uuid[])`, [o.sellerOrderIds]);

    expectError(await rpc("admin.dataRequests.erase", { id: r.id, confirm: "wrong name", note: "Verified" }, admin.token), "BAD_REQUEST");
    expectError(await rpc("admin.dataRequests.erase", { id: r.id, confirm: "Erase Me Please", note: "Verified" }, support.token), "FORBIDDEN");
    const done = await ok<AdminDataRequestRow>("admin.dataRequests.erase", { id: r.id, confirm: "erase me please", note: "Verified by phone call" }, admin.token);
    expect(done.status).toBe("completed");

    const [u] = await q<{ name: string; email: string; phone_number: string | null; banned: boolean }>(`select name, email, phone_number, banned from users where id = $1`, [c.userId]);
    expect(u).toMatchObject({ name: "Deleted customer", phone_number: null, banned: true });
    expect(u!.email).toBe(`${c.userId}@deleted.invalid`);
    expect(await q(`select 1 from sessions where user_id = $1`, [c.userId])).toHaveLength(0);
    expect(await q(`select 1 from auth_accounts where user_id = $1`, [c.userId])).toHaveLength(0);
    const [a] = await q<{ line1: string; phone: string; deleted_at: Date | null }>(`select line1, phone, deleted_at from addresses where user_id = $1`, [c.userId]);
    expect(a).toMatchObject({ line1: "Removed", phone: "0000000000" });
    expect(a!.deleted_at).not.toBeNull();

    // Kept for the law.
    const [order] = await q<{ total_paise: string }>(`select total_paise from orders where id = $1`, [o.orderId]);
    expect(Number(order!.total_paise)).toBe(o.totalPaise);
    expect(await q(`select count(*)::int as n from journal_entries where ref_id = any($1::uuid[])`, [o.sellerOrderIds])).toEqual(ledgerBefore);
    const [log] = await q<{ after: { erased: boolean; kept: string[] } }>(`select after from audit_logs where entity_id = $1 and action = 'customer.erase'`, [c.userId]);
    expect(log!.after.erased).toBe(true);
    expect(log!.after.kept).toContain("ledger");

    // The old phone can't sign in to it any more (a new sign-in makes a brand-new account).
    const token = await signInFresh(c.phone);
    const me = await ok<{ id: string }>("account.me", {}, token);
    expect(me.id).not.toBe(c.userId);
    expectError(await rpc("admin.dataRequests.erase", { id: r.id, confirm: "Deleted customer", note: "Again" }, admin.token), "BAD_REQUEST");
  });
});

describe("grievances (48 hours to acknowledge, one month to resolve)", () => {
  it("sets the deadlines, stamps each step, needs reasons, and shows in the queue", async () => {
    const c = await newCustomer();
    const t = await ok<{ id: string; ticketNo: string; acknowledgeBy: string; resolveBy: string }>(
      "support.report",
      { topic: "other", message: "The seller was rude and refused to take back a broken item.", grievance: true },
      c.token,
    );
    const hours = (iso: string) => (new Date(iso).getTime() - Date.now()) / 3_600_000;
    expect(hours(t.acknowledgeBy)).toBeGreaterThan(47.9);
    expect(hours(t.acknowledgeBy)).toBeLessThanOrEqual(48);
    expect(hours(t.resolveBy) / 24).toBeGreaterThan(29.9);

    const list = await ok<{ items: AdminCareRow[] }>("admin.care.list", { kind: "grievance", q: t.ticketNo }, support.token);
    expect(list.items[0]).toMatchObject({ ticketNo: t.ticketNo, clock: "ack", status: "open", source: "report_problem" });
    expect(list.items[0]!.minutesLeft).toBeGreaterThan(47 * 60);

    // Near the 48-hour deadline → counted for the dashboard.
    await q(`update support_tickets set acknowledge_by = now() + interval '2 hours' where id = $1`, [t.id]);
    const queue = await ok<CareQueue>("admin.care.queue", {}, support.token);
    expect(queue.grievancesNearAck).toBeGreaterThanOrEqual(1);
    expect(queue.urgent.map((x) => x.id)).toContain(t.id);
    const soon = await ok<{ items: AdminCareRow[] }>("admin.care.list", { kind: "grievance", sla: "due_soon" }, support.token);
    expect(soon.items.map((x) => x.id)).toContain(t.id);

    const acked = await ok<AdminDisputeDetail>("admin.care.action", { id: t.id, action: "acknowledge" }, support.token);
    expect(acked.status).toBe("acknowledged");
    expect(acked.acknowledgedAt).toBeTruthy();
    expect(acked.clock).toBe("resolve");

    expectError(await rpc("admin.care.action", { id: t.id, action: "escalate" }, support.token), "BAD_REQUEST");
    const esc = await ok<AdminDisputeDetail>("admin.care.action", { id: t.id, action: "escalate", note: "Customer threatens consumer court" }, support.token);
    expect(esc.escalatedAt).toBeTruthy();
    expectError(await rpc("admin.care.action", { id: t.id, action: "acknowledge" }, support.token), "BAD_REQUEST");

    const res = await ok<AdminDisputeDetail>("admin.care.action", { id: t.id, action: "resolve", note: "Shop collected the item and refunded" }, support.token);
    expect(res).toMatchObject({ status: "resolved", clock: null });
    expect(res.resolvedAt).toBeTruthy();
    expect(res.messages.some((m) => !m.isInternal && m.body.includes("Shop collected"))).toBe(true);
    const actions = await q<{ action: string }>(`select action from audit_logs where entity_id = $1 order by seq`, [t.id]);
    expect(actions.map((a) => a.action)).toEqual(["grievance.acknowledge", "grievance.escalate", "grievance.resolve"]);

    // The customer sees the decision.
    const mine = await ok<MyTicket[]>("support.tickets", {}, c.token);
    expect(mine.find((x) => x.id === t.id)?.status).toBe("resolved");
  });

  it("works out which deadline is running and whether it was met", () => {
    const now = Date.parse("2026-12-25T10:00:00Z");
    expect(careClock({ status: "open", acknowledged_at: null, acknowledge_by: new Date(now + 3_600_000), resolve_by: new Date(now + 9e9) }, now)).toEqual({ clock: "ack", minutesLeft: 60 });
    expect(careClock({ status: "acknowledged", acknowledged_at: new Date(now), acknowledge_by: new Date(now), resolve_by: new Date(now - 120_000) }, now)).toEqual({ clock: "resolve", minutesLeft: -2 });
    expect(careClock({ status: "closed", acknowledged_at: null, acknowledge_by: null, resolve_by: null }, now).clock).toBeNull();
    expect(slaMet({ acknowledgeBy: "2026-12-25T10:00:00Z", acknowledgedAt: "2026-12-25T11:00:00Z", resolveBy: "2027-01-25T10:00:00Z", resolvedAt: "2026-12-26T10:00:00Z" }, now)).toBe("Acknowledgement late");
    expect(slaMet({ acknowledgeBy: "2026-12-25T10:00:00Z", acknowledgedAt: "2026-12-25T09:00:00Z", resolveBy: "2027-01-25T10:00:00Z", resolvedAt: null }, now)).toBe("Yes");
  });
});

describe("disputes: one thread between the customer, the shop and support", () => {
  it("opens on a seller order, lets the shop reply, and needs an outcome to resolve", async () => {
    const c = await newCustomer();
    const s = await shop(101);
    const o = await place(c, [{ variantId: s.variants[0]!.id, qty: 1 }], "cod");
    const soId = o.sellerOrderIds[0]!;
    const found = await ok<{ sellerOrderId: string }[]>("admin.care.disputableOrders", { q: o.orderNo }, support.token);
    expect(found.map((x) => x.sellerOrderId)).toContain(soId);

    const d = await ok<{ id: string; ticketNo: string }>(
      "admin.care.openDispute",
      { sellerOrderId: soId, subject: "Item arrived damaged", message: "Customer says the item arrived broken. Shop, please reply." },
      support.token,
    );
    expectError(await rpc("admin.care.openDispute", { sellerOrderId: soId, subject: "Second dispute", message: "Should be refused as one is open" }, support.token), "BAD_REQUEST");

    // Both sides see it.
    const shopView = await ok<MyTicket[]>("support.tickets", {}, s.token);
    expect(shopView.find((x) => x.id === d.id)?.kind).toBe("dispute");
    const custView = await ok<MyTicket[]>("support.tickets", {}, c.token);
    expect(custView.find((x) => x.id === d.id)).toBeTruthy();
    await ok("support.reply", { id: d.id, message: "We packed it carefully; please send a photo." }, s.token);
    await ok("support.reply", { id: d.id, message: "Photo attached in the return request." }, c.token);
    // Someone else's ticket stays private.
    const other = await newCustomer();
    expectError(await rpc("support.reply", { id: d.id, message: "Not mine" }, other.token), "NOT_FOUND");

    await ok("admin.care.message", { id: d.id, body: "Checked the photos; looks like transit damage.", internal: true }, support.token);
    const detail = await ok<AdminDisputeDetail>("admin.care.detail", { id: d.id }, support.token);
    expect(detail.messages.map((m) => m.authorRole)).toEqual(["staff", "seller", "customer", "staff"]);
    expect(detail.messages[3]!.isInternal).toBe(true);
    expect(detail.clock).toBe("ack");
    const custAfter = await ok<MyTicket[]>("support.tickets", {}, c.token);
    expect(custAfter.find((x) => x.id === d.id)!.messages.some((m) => m.body.includes("transit damage"))).toBe(false);

    expectError(await rpc("admin.care.action", { id: d.id, action: "resolve", note: "Refund" }, support.token), "BAD_REQUEST");
    const res = await ok<AdminDisputeDetail>("admin.care.action", { id: d.id, action: "resolve", outcome: "refund_full", note: "Refund from the order page" }, support.token);
    expect(res.outcome).toMatch(/^Full refund to the customer/);
    const [n] = await q<{ n: number }>(`select count(*)::int as n from notifications n join sellers se on se.owner_user_id = n.user_id where se.id = $1 and n.title like 'Dispute%decided'`, [s.sellerId]);
    expect(n!.n).toBeGreaterThanOrEqual(1);
  });
});

describe("review moderation: keyword flags and hiding with a reason", () => {
  it("flags reviews by keyword and hides one with a reason", async () => {
    const [rv] = await q<{ id: string; body: string }>(`select id, body from reviews where status = 'published' and length(body) > 10 order by created_at limit 1`);
    const word = `zzflag${Date.now()}`;
    await q(`update reviews set body = $1 where id = $2`, [`${rv!.body} ${word}`, rv!.id]);
    const k = await ok<{ id: string; matches: number }>("admin.reviewModeration.addKeyword", { keyword: word, reason: "Test word" }, support.token);
    expect(k.matches).toBe(1);
    const flagged = await ok<{ items: { reviewId: string; matched: string[] }[] }>("admin.reviewModeration.flagged", {}, support.token);
    expect(flagged.items.find((x) => x.reviewId === rv!.id)?.matched).toEqual([word]);

    expectError(await rpc("admin.reviewModeration.setHidden", { reviewId: rv!.id, hidden: true, reason: "x" }, support.token), "BAD_REQUEST");
    await ok("admin.reviewModeration.setHidden", { reviewId: rv!.id, hidden: true, reason: "Abusive words" }, support.token);
    const [after] = await q<{ status: string }>(`select status from reviews where id = $1`, [rv!.id]);
    expect(after!.status).toBe("hidden");
    const [log] = await q<{ reason: string }>(`select reason from audit_logs where entity_id = $1 and action = 'review.hide'`, [rv!.id]);
    expect(log!.reason).toBe("Abusive words");
    const flaggedAfter = await ok<{ items: { reviewId: string }[] }>("admin.reviewModeration.flagged", {}, support.token);
    expect(flaggedAfter.items.map((x) => x.reviewId)).not.toContain(rv!.id);

    await ok("admin.reviewModeration.setHidden", { reviewId: rv!.id, hidden: false, reason: "Reviewed again" }, support.token);
    await q(`update reviews set body = $1 where id = $2`, [rv!.body, rv!.id]);
    await ok("admin.reviewModeration.removeKeyword", { id: k.id }, support.token);
    expectError(await rpc("admin.reviewModeration.removeKeyword", { id: k.id }, support.token), "NOT_FOUND");
  });
});

describe("helpers", () => {
  it("masks IPs and picks the confirmation word", () => {
    expect(maskIp("103.21.4.77")).toBe("103.21.•.•");
    expect(maskIp("2401:4900:1c2a::1")).toBe("2401:4900:…");
    expect(confirmWordFor("  Ruth  ")).toBe("Ruth");
    expect(confirmWordFor("")).toBe("BLOCK");
    expect(confirmWordFor("Deleted customer")).toBe("BLOCK");
  });
});

import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  BroadcastRow,
  NotifyLogRow,
  NotifyTemplateRow,
  SaleAlertRecipient,
  SaleAlertsState,
} from "@toumun/contracts";
import { db } from "../src/db";
import { BROADCASTS_PER_DAY, runBroadcasts, sendSaleDigests } from "../src/lib/broadcasts";
import { clearMessageSettingsCache } from "../src/lib/message-settings";
import { clearTemplateOverrideCache } from "../src/lib/notification-templates";
import {
  notifySellerOrdersConfirmed,
  queueCustomerOrderUpdate,
  WHATSAPP_FLAG,
} from "../src/lib/notify";
import {
  expectBooksAndStockConsistent,
  expectError,
  newCustomer,
  newPhone,
  ok,
  place,
  q,
  rpc,
  shop,
  signIn,
  type Customer,
  type Shop,
} from "./helpers";

/**
 * Marketing & website → Notifications (phase2plan.md 4.13): who is told about each sale (exactly one alert per
 * person per channel for every order), message switches and wording, test sends to oneself only, broadcasts that
 * respect opt-outs and rate limits, the delivery log without message bodies, and the permission matrix.
 */

const OWNER_PHONE = "+919800000300";

async function staff(role: string) {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(
    `update users set role = $1, name = $2, email = $3 where phone_number = $4 returning id`,
    [role, `Test ${role} ${phone.slice(-4)}`, `${role}.${phone.slice(-6)}@example.com`, phone],
  );
  return { token, id: u!.id, phone };
}

let owner: string;
let ownerId: string;
let ownerEmail: string | null = null;
let admin: Awaited<ReturnType<typeof staff>>;
let support: Awaited<ReturnType<typeof staff>>;
let finance: Awaited<ReturnType<typeof staff>>;
let catalog: Awaited<ReturnType<typeof staff>>;
let a: Shop;
let b: Shop;

const line = (s: Shop) => [...s.variants].sort((x, y) => y.available - x.available)[0]!;

const saleRows = (orderId: string) =>
  q<{ user_id: string; channel: string; status: string; meta: Record<string, unknown> | null }>(
    `select user_id, channel, status, meta from notifications where template_code = 'admin.sale' and href = $1 order by user_id, channel`,
    [`/orders/${orderId}`],
  );

const auditOf = (entityType: string, entityId: string) =>
  q<{ action: string; before: unknown; after: unknown; reason: string | null; actor_id: string }>(
    `select action, before, after, reason, actor_id from audit_logs where entity_type = $1 and entity_id = $2 order by seq desc`,
    [entityType, entityId],
  );

beforeAll(async () => {
  owner = await signIn(OWNER_PHONE);
  ownerId = (await ok<{ id: string }>("account.me", {}, owner)).id;
  ownerEmail = (await q<{ email: string }>(`select email from users where id = $1`, [ownerId]))[0]!
    .email;
  await q(`update users set email = 'owner.test@example.com' where id = $1`, [ownerId]);
  [admin, support, finance, catalog] = [
    await staff("admin"),
    await staff("support"),
    await staff("finance"),
    await staff("catalog"),
  ];
  [a, b] = [await shop(105), await shop(106)];
  await q(`delete from sale_alert_recipients`);
  await q(`delete from notification_templates where code in ('order.accepted', 'admin.sale')`);
  clearTemplateOverrideCache();
  clearMessageSettingsCache();
});

afterAll(async () => {
  // Leave the shared test database as other files expect it: no saved list (every admin is told), defaults.
  await q(`delete from sale_alert_recipients`);
  await q(`delete from notification_templates where code in ('order.accepted', 'admin.sale')`);
  await q(`update feature_flags set enabled = false where key = $1`, [WHATSAPP_FLAG]);
  await q(`update users set email = $1 where id = $2`, [ownerEmail, ownerId]);
  clearTemplateOverrideCache();
  clearMessageSettingsCache();
  await expectBooksAndStockConsistent();
});

describe("permissions (notifications.manage: admin and owner only)", () => {
  const CASES: [string, unknown][] = [
    ["admin.notifications.templates", {}],
    ["admin.notifications.broadcasts", {}],
    ["admin.notifications.log", {}],
    ["admin.saleAlerts.get", {}],
    ["admin.notifications.preview", { code: "order.placed", channel: "push" }],
  ];
  it.each(CASES)("%s", async (path, input) => {
    for (const who of [support, finance, catalog])
      expectError(await rpc(path, input, who.token), "FORBIDDEN");
    const c = await newCustomer();
    expectError(await rpc(path, input, c.token), "FORBIDDEN");
    expectError(await rpc(path, input), "UNAUTHORIZED");
    expect((await rpc(path, input, admin.token)).status).toBe(200);
    expect((await rpc(path, input, owner)).status).toBe(200);
  });

  it("mutations are refused for other roles too", async () => {
    expectError(
      await rpc(
        "admin.saleAlerts.save",
        { userId: support.id, push: true, email: "each", sms: true, whatsapp: false },
        support.token,
      ),
      "FORBIDDEN",
    );
    expectError(
      await rpc(
        "admin.notifications.saveTemplate",
        { code: "order.placed", channel: "push", enabled: false },
        catalog.token,
      ),
      "FORBIDDEN",
    );
  });
});

describe("who is told about each sale", () => {
  it("only staff can be added; each change is audited with before and after", async () => {
    const c = await newCustomer();
    expectError(
      await rpc(
        "admin.saleAlerts.save",
        { userId: c.userId, push: true, email: "each", sms: true, whatsapp: false },
        owner,
      ),
      "BAD_REQUEST",
    );
    const me = await ok<SaleAlertRecipient>(
      "admin.saleAlerts.save",
      { userId: ownerId, push: true, email: "each", sms: true, whatsapp: false },
      owner,
    );
    expect(me).toMatchObject({ isOwner: true, email: "each", sms: true });
    expect(me.phoneMasked).not.toContain("9800000300");
    await ok(
      "admin.saleAlerts.save",
      { userId: admin.id, push: false, email: "hourly", sms: false, whatsapp: true },
      owner,
    );
    await ok(
      "admin.saleAlerts.save",
      { userId: support.id, push: false, email: "off", sms: true, whatsapp: false },
      admin.token,
    );
    const [add, ...rest] = await auditOf("sale_alert_recipient", admin.id);
    expect(rest).toHaveLength(0);
    expect(add).toMatchObject({
      action: "sale_alert.add",
      before: null,
      after: { mail: "hourly", sms: false },
    });

    await ok(
      "admin.saleAlerts.save",
      { userId: support.id, push: false, email: "off", sms: false, whatsapp: false },
      owner,
    );
    const [upd] = await auditOf("sale_alert_recipient", support.id);
    expect(upd).toMatchObject({
      action: "sale_alert.update",
      before: { sms: true },
      after: { sms: false },
    });

    const state = await ok<SaleAlertsState>("admin.saleAlerts.get", {}, owner);
    expect(state.recipients.map((r) => r.userId)).toEqual(
      expect.arrayContaining([ownerId, admin.id, support.id]),
    );
    expect(state.recipients[0]!.isOwner).toBe(true);
    expect(state.candidates.some((x) => x.userId === finance.id)).toBe(true);
    expect(state.candidates.some((x) => x.userId === admin.id)).toBe(false);
    expect(state.whatsapp).toEqual({ enabled: false, connected: false });
  });

  it("every order gives exactly one alert per person per chosen channel, never twice", async () => {
    const c = await newCustomer();
    const o = await place(
      c,
      [
        { variantId: line(a).id, qty: 1 },
        { variantId: line(b).id, qty: 1 },
      ],
      "cod",
    );
    const rows = await saleRows(o.orderId);
    const of = (uid: string) =>
      rows
        .filter((r) => r.user_id === uid)
        .map((r) => r.channel)
        .sort();
    // Owner: bell + email each order + SMS. Admin: bell only (hourly email, SMS off, WhatsApp switched off platform-wide).
    expect(of(ownerId)).toEqual(["email", "inapp", "sms"]);
    expect(of(admin.id)).toEqual(["inapp"]);
    expect(of(support.id)).toEqual(["inapp"]);
    expect(
      rows.filter((r) => !["inapp"].includes(r.channel)).every((r) => r.status === "queued"),
    ).toBe(true);
    const sms = rows.find((r) => r.channel === "sms")!;
    expect((sms.meta as { sms: { vars: Record<string, string> } }).sms.vars).toMatchObject({
      orderNo: o.orderNo,
      payment: "Cash on delivery (COD)",
    });
    // Nobody else (other admins aren't on the list now).
    expect(new Set(rows.map((r) => r.user_id))).toEqual(new Set([ownerId, admin.id, support.id]));

    await notifySellerOrdersConfirmed(db, o.sellerOrderIds);
    await notifySellerOrdersConfirmed(db, [o.sellerOrderIds[0]!]);
    expect(await saleRows(o.orderId)).toHaveLength(rows.length);
  });

  it("WhatsApp copies go out only once the platform switch is on, to people who chose it", async () => {
    await q(
      `insert into feature_flags (key, enabled) values ($1, true) on conflict (key) do update set enabled = true`,
      [WHATSAPP_FLAG],
    );
    const o = await place(await newCustomer(), [{ variantId: line(a).id, qty: 1 }], "cod");
    const rows = await saleRows(o.orderId);
    expect(rows.filter((r) => r.channel === "whatsapp").map((r) => r.user_id)).toEqual([admin.id]);
    await q(`update feature_flags set enabled = false where key = $1`, [WHATSAPP_FLAG]);
  });

  it("orders from staff test accounts don't alert anyone", async () => {
    const c = await newCustomer();
    await q(`update users set is_test_user = true where id = $1`, [c.userId]);
    const o = await place(c, [{ variantId: line(a).id, qty: 1 }], "cod");
    expect(await saleRows(o.orderId)).toHaveLength(0);
  });

  it("the hourly email digest lists the last hour's sales once per person", async () => {
    const o = await place(await newCustomer(), [{ variantId: line(b).id, qty: 1 }], "cod");
    // As if the sale alert had fired 10 minutes into the previous hour (IST).
    await q(
      `update idempotency_keys set created_at = (date_trunc('hour', now() at time zone 'Asia/Kolkata') - interval '50 minutes') at time zone 'Asia/Kolkata' where key = $1`,
      [`notify:admin.sale:${o.orderId}`],
    );
    expect(await sendSaleDigests(db)).toBe(1);
    expect(await sendSaleDigests(db)).toBe(0);
    const [d] = await q<{ user_id: string; title: string; body: string; status: string }>(
      `select user_id, title, body, status from notifications where template_code = 'admin.sale_digest' and user_id = $1 order by created_at desc limit 1`,
      [admin.id],
    );
    expect(d).toMatchObject({ user_id: admin.id, status: "queued" });
    expect(d!.body).toContain(o.orderNo);
  });

  it("a test alert goes to the person testing, on their own channels", async () => {
    const r = await ok<{ channels: string[] }>("admin.saleAlerts.test", {}, owner);
    expect(r.channels.sort()).toEqual(["email", "inapp", "sms"]);
    const rows = await q<{ user_id: string }>(
      `select distinct user_id from notifications where template_code = 'admin.test' and created_at > now() - interval '1 minute'`,
    );
    expect(rows.map((x) => x.user_id)).toEqual([ownerId]);
    expectError(
      await rpc("admin.saleAlerts.test", {}, (await staff("admin")).token),
      "BAD_REQUEST",
    );
  });

  it("the last person can't be removed; removing is audited", async () => {
    await ok("admin.saleAlerts.remove", { userId: support.id }, owner);
    await ok("admin.saleAlerts.remove", { userId: admin.id }, owner);
    expectError(await rpc("admin.saleAlerts.remove", { userId: ownerId }, owner), "CONFLICT");
    expectError(await rpc("admin.saleAlerts.remove", { userId: randomUUID() }, owner), "NOT_FOUND");
    const [rm] = await auditOf("sale_alert_recipient", admin.id);
    expect(rm).toMatchObject({ action: "sale_alert.remove", after: null });
  });

  it("WhatsApp can't be switched on before the Business account is connected; switching off is audited", async () => {
    expectError(
      await rpc(
        "admin.saleAlerts.setWhatsApp",
        { enabled: true, reason: "Account approved" },
        owner,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc("admin.saleAlerts.setWhatsApp", { enabled: false, reason: "" }, owner),
      "BAD_REQUEST",
    );
    await ok("admin.saleAlerts.setWhatsApp", { enabled: false, reason: "Not approved yet" }, owner);
    const [x] = await auditOf("feature_flag", WHATSAPP_FLAG);
    expect(x).toMatchObject({
      action: "feature_flag.update",
      after: { enabled: false },
      reason: "Not approved yet",
    });
  });
});

describe("messages: switches, wording, preview and test sends", () => {
  let c: Customer;
  let soId: string;

  beforeAll(async () => {
    c = await newCustomer();
    await q(
      `insert into devices (user_id, push_token, platform, app) values ($1, $2, 'android', 'customer')`,
      [c.userId, `ExponentPushToken[test-${randomUUID()}]`],
    );
    const o = await place(c, [{ variantId: line(a).id, qty: 1 }], "cod");
    soId = o.sellerOrderIds[0]!;
  });

  const accepted = () =>
    q<{ channel: string; title: string }>(
      `select channel, title from notifications where user_id = $1 and template_code = 'order.accepted' order by created_at desc, channel`,
      [c.userId],
    );

  it("lists every event and channel with its default wording", async () => {
    const t = await ok<{ events: { code: string }[]; rows: NotifyTemplateRow[] }>(
      "admin.notifications.templates",
      {},
      admin.token,
    );
    expect(t.events.map((e) => e.code)).toEqual(
      expect.arrayContaining(["order.placed", "admin.sale", "otp", "order.update"]),
    );
    const push = t.rows.find((r) => r.code === "order.accepted" && r.channel === "push")!;
    expect(push).toMatchObject({ enabled: true, locked: false, title: null });
    expect(push.defaultTitle).toContain("accepted order");
    expect(t.rows.find((r) => r.code === "otp" && r.channel === "sms")!.locked).toBe(true);
    expect(
      t.rows.find((r) => r.code === "order.update" && r.channel === "whatsapp")!.approvalStatus,
    ).toBeNull();
  });

  it("refuses unknown variables and switching off messages customers need", async () => {
    expectError(
      await rpc(
        "admin.notifications.saveTemplate",
        { code: "order.accepted", channel: "push", enabled: true, title: "Hi {{customerPhone}}" },
        owner,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.notifications.saveTemplate",
        { code: "order.out_for_delivery", channel: "sms", enabled: false },
        owner,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.notifications.saveTemplate",
        { code: "otp", channel: "push", enabled: true },
        owner,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.notifications.saveTemplate",
        { code: "order.placed", channel: "sms", enabled: true, dltTemplateId: "12ab" },
        owner,
      ),
      "BAD_REQUEST",
    );
  });

  it("saved wording is what customers get; a switched-off channel isn't sent; all audited", async () => {
    const pv = await ok<{ title: string; unknownVariables: string[] }>(
      "admin.notifications.preview",
      {
        code: "order.accepted",
        channel: "inapp",
        title: "{{store}} said yes to {{orderNo}} {{oops}}",
      },
      admin.token,
    );
    expect(pv.title).toContain("Lamka Fresh Mart");
    expect(pv.unknownVariables).toEqual(["oops"]);

    await ok(
      "admin.notifications.saveTemplate",
      {
        code: "order.accepted",
        channel: "inapp",
        enabled: true,
        title: "{{store}} said yes to {{orderNo}}",
      },
      owner,
    );
    const off = await ok<NotifyTemplateRow>(
      "admin.notifications.saveTemplate",
      { code: "order.accepted", channel: "push", enabled: false },
      owner,
    );
    expect(off.enabled).toBe(false);
    const [log] = await auditOf("notification_template", "push:order.accepted");
    expect(log).toMatchObject({
      action: "notification_template.save",
      before: null,
      after: { enabled: false },
    });

    await queueCustomerOrderUpdate(db, soId, "accepted", null);
    const rows = await accepted();
    expect(rows.map((r) => r.channel)).toEqual(["inapp"]);
    expect(rows[0]!.title).toMatch(/ said yes to /);

    // Back to the defaults: the row is removed and push goes out again with the default wording.
    await ok(
      "admin.notifications.saveTemplate",
      { code: "order.accepted", channel: "push", enabled: true },
      owner,
    );
    await ok(
      "admin.notifications.saveTemplate",
      { code: "order.accepted", channel: "inapp", enabled: true, title: "" },
      owner,
    );
    expect(
      await q(`select 1 from notification_templates where code = 'order.accepted'`),
    ).toHaveLength(0);
    await q(`delete from notifications where user_id = $1 and template_code = 'order.accepted'`, [
      c.userId,
    ]);
    await queueCustomerOrderUpdate(db, soId, "accepted", null);
    const again = await accepted();
    expect(again.map((r) => r.channel).sort()).toEqual(["inapp", "push"]);
    expect(again[0]!.title).toContain("accepted order");
  });

  it("SMS and WhatsApp keep their provider template id, DLT id and approval status", async () => {
    const r = await ok<NotifyTemplateRow>(
      "admin.notifications.saveTemplate",
      {
        code: "admin.sale",
        channel: "sms",
        enabled: true,
        templateId: "flow_sale_1",
        dltTemplateId: "1107170000000000001",
        approvalStatus: "approved",
      },
      owner,
    );
    expect(r).toMatchObject({
      templateId: "flow_sale_1",
      dltTemplateId: "1107170000000000001",
      approvalStatus: "approved",
    });
    const wa = await ok<NotifyTemplateRow>(
      "admin.notifications.saveTemplate",
      {
        code: "order.update",
        channel: "whatsapp",
        enabled: true,
        templateId: "order_update",
        approvalStatus: "submitted",
      },
      owner,
    );
    expect(wa.approvalStatus).toBe("submitted");
    await q(`delete from notification_templates where code = 'order.update'`);
    clearTemplateOverrideCache();
  });

  it("a test goes to the signed-in staff member only, and is limited to 10 an hour", async () => {
    await q(`delete from notifications where user_id = $1 and template_code = 'admin.test'`, [
      ownerId,
    ]);
    const email = await ok<{ to: string }>(
      "admin.notifications.testSend",
      { code: "order.placed", channel: "email" },
      owner,
    );
    expect(email.to).toBe("o•••@example.com");
    const sms = await ok<{ to: string }>(
      "admin.notifications.testSend",
      { code: "admin.sale", channel: "sms" },
      owner,
    );
    expect(sms.to).not.toContain("98000");
    const rows = await q<{
      user_id: string;
      channel: string;
      title: string;
      meta: { sms?: { template?: string } } | null;
    }>(
      `select user_id, channel, title, meta from notifications where template_code = 'admin.test' and user_id = $1 order by created_at`,
      [ownerId],
    );
    expect(rows.map((r) => r.channel)).toEqual(["email", "sms"]);
    expect(rows[0]!.title).toBe("[Test] Order NK-26-104213 placed");
    expect(rows[1]!.meta?.sms?.template).toBe("flow_sale_1");
    expectError(
      await rpc("admin.notifications.testSend", { code: "order.placed", channel: "push" }, owner),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.notifications.testSend",
        { code: "order.update", channel: "whatsapp" },
        owner,
      ),
      "BAD_REQUEST",
    );
    for (let i = 0; i < 8; i++)
      await ok("admin.notifications.testSend", { code: "order.placed", channel: "inapp" }, owner);
    expectError(
      await rpc("admin.notifications.testSend", { code: "order.placed", channel: "inapp" }, owner),
      "TOO_MANY_REQUESTS",
    );
    await q(`delete from notifications where user_id = $1 and template_code = 'admin.test'`, [
      ownerId,
    ]);
  });
});

describe("broadcasts", () => {
  const place_ = `Testville ${randomUUID().slice(0, 8)}`;
  const people: Record<string, Customer> = {};

  async function inTown(
    consent: "yes" | "withdrawn" | "no",
    opts: { test?: boolean; app?: boolean } = {},
  ) {
    const c = await newCustomer();
    await q(`update addresses set locality = $1 where user_id = $2`, [place_, c.userId]);
    if (consent !== "no")
      await q(
        `insert into consents (user_id, purpose, notice_version, channel, withdrawn_at) values ($1, 'marketing', '1', 'web', $2)`,
        [c.userId, consent === "withdrawn" ? new Date().toISOString() : null],
      );
    if (opts.test) await q(`update users set is_test_user = true where id = $1`, [c.userId]);
    if (opts.app)
      await q(
        `insert into devices (user_id, push_token, platform, app) values ($1, $2, 'android', 'customer')`,
        [c.userId, `ExponentPushToken[b-${randomUUID()}]`],
      );
    return c;
  }

  const got = (broadcastId: string) =>
    q<{ user_id: string; channel: string; status: string }>(
      `select user_id, channel, status from notifications where template_code = 'broadcast' and meta->>'broadcastId' = $1 order by user_id, channel`,
      [broadcastId],
    );

  beforeAll(async () => {
    await q(`delete from broadcasts`);
    people.app = await inTown("yes", { app: true });
    people.noApp = await inTown("yes");
    people.withdrawn = await inTown("withdrawn", { app: true });
    people.never = await inTown("no", { app: true });
    people.tester = await inTown("yes", { test: true, app: true });
  });

  const segment = () => ({ localities: [place_], lastOrderWithinDays: null, noOrderForDays: null });

  it("counts only customers who agreed to offers, not test accounts", async () => {
    const r = await ok<{ count: number; withApp: number; heldBack: number }>(
      "admin.notifications.broadcastAudience",
      { segment: segment() },
      admin.token,
    );
    expect(r).toEqual({ count: 2, withApp: 1, heldBack: 0 });
  });

  it("validates the message, the link and the time", async () => {
    const base = {
      title: "Fresh kiwis today",
      body: "Organic kiwis just arrived in Lamka.",
      channels: ["push", "inapp"],
      segment: segment(),
    };
    expectError(
      await rpc(
        "admin.notifications.createBroadcast",
        { ...base, href: "https://evil.example.com" },
        owner,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.notifications.createBroadcast",
        { ...base, sendAt: new Date(Date.now() - 3_600_000).toISOString() },
        owner,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc("admin.notifications.createBroadcast", { ...base, channels: [] }, owner),
      "BAD_REQUEST",
    );
    expectError(
      await rpc("admin.notifications.createBroadcast", { ...base, title: "x" }, owner),
      "BAD_REQUEST",
    );
  });

  it("goes out through the worker to opted-in customers only: push to the app, in-app to everyone; audited", async () => {
    const r = await ok<BroadcastRow>(
      "admin.notifications.createBroadcast",
      {
        title: "Fresh kiwis today",
        body: "Organic kiwis just arrived in Lamka.",
        href: "/offers",
        channels: ["push", "inapp"],
        segment: segment(),
      },
      owner,
    );
    expect(r).toMatchObject({ status: "scheduled", recipientCount: 0 });
    expect(r.segmentLabel).toContain(place_);
    const [x] = await auditOf("broadcast", r.id);
    expect(x).toMatchObject({ action: "broadcast.create", actor_id: ownerId });

    expect(await runBroadcasts(db)).toBe(2);
    const rows = await got(r.id);
    const by = (c: Customer) =>
      rows
        .filter((n) => n.user_id === c.userId)
        .map((n) => n.channel)
        .sort();
    expect(by(people.app!)).toEqual(["inapp", "push"]);
    expect(by(people.noApp!)).toEqual(["inapp"]);
    expect(by(people.withdrawn!)).toEqual([]);
    expect(by(people.never!)).toEqual([]);
    expect(by(people.tester!)).toEqual([]);
    expect(await runBroadcasts(db)).toBe(0);

    const list = await ok<{ items: BroadcastRow[]; limits: { usedToday: number } }>(
      "admin.notifications.broadcasts",
      {},
      admin.token,
    );
    const mine = list.items.find((i) => i.id === r.id)!;
    expect(mine).toMatchObject({ status: "sent", recipientCount: 2, sentCount: 2 });
    expect(list.limits.usedToday).toBe(1);
  });

  it("nobody gets more than one broadcast a day", async () => {
    const r = await rpc(
      "admin.notifications.createBroadcast",
      {
        title: "Second today",
        body: "Another message for the same people.",
        channels: ["inapp"],
        segment: segment(),
      },
      owner,
    );
    expectError(r, "BAD_REQUEST");
    const aud = await ok<{ count: number; heldBack: number }>(
      "admin.notifications.broadcastAudience",
      { segment: segment() },
      owner,
    );
    expect(aud).toEqual({ count: 0, withApp: 0, heldBack: 2 });
    // A newcomer to the area is still reachable; the two already messaged are skipped by the sender too.
    people.newcomer = await inTown("yes");
    const b2 = await ok<BroadcastRow>(
      "admin.notifications.createBroadcast",
      {
        title: "Welcome offer",
        body: "Ten percent off your first order.",
        channels: ["inapp"],
        segment: segment(),
      },
      owner,
    );
    expect(await runBroadcasts(db)).toBe(1);
    expect((await got(b2.id)).map((n) => n.user_id)).toEqual([people.newcomer.userId]);
  });

  it(`at most ${BROADCASTS_PER_DAY} a day; a scheduled one can be cancelled with a reason`, async () => {
    for (
      let i = (
        await ok<{ limits: { usedToday: number } }>("admin.notifications.broadcasts", {}, owner)
      ).limits.usedToday;
      i < BROADCASTS_PER_DAY;
      i++
    ) {
      await inTown("yes");
      await ok(
        "admin.notifications.createBroadcast",
        {
          title: `Offer ${i}`,
          body: "A message for new people in town.",
          channels: ["inapp"],
          segment: segment(),
        },
        owner,
      );
    }
    await inTown("yes");
    expectError(
      await rpc(
        "admin.notifications.createBroadcast",
        {
          title: "One too many",
          body: "This one is over the daily limit.",
          channels: ["inapp"],
          segment: segment(),
        },
        owner,
      ),
      "CONFLICT",
    );
    const tomorrow = new Date(Date.now() + 26 * 3_600_000).toISOString();
    const later = await ok<BroadcastRow>(
      "admin.notifications.createBroadcast",
      {
        title: "Tomorrow's deal",
        body: "Free delivery all day tomorrow.",
        channels: ["inapp"],
        segment: segment(),
        sendAt: tomorrow,
      },
      owner,
    );
    expect(later.status).toBe("scheduled");
    expectError(
      await rpc("admin.notifications.cancelBroadcast", { id: later.id, reason: "" }, owner),
      "BAD_REQUEST",
    );
    const cancelled = await ok<BroadcastRow>(
      "admin.notifications.cancelBroadcast",
      { id: later.id, reason: "Wrong date" },
      admin.token,
    );
    expect(cancelled.status).toBe("cancelled");
    expectError(
      await rpc("admin.notifications.cancelBroadcast", { id: later.id, reason: "Again" }, owner),
      "CONFLICT",
    );
    const [x] = await auditOf("broadcast", later.id);
    expect(x).toMatchObject({
      action: "broadcast.cancel",
      reason: "Wrong date",
      after: { status: "cancelled" },
    });
  });
});

describe("delivery log", () => {
  it("lists sends newest first with provider ids and a masked recipient, never the message", async () => {
    const page = await ok<{
      items: NotifyLogRow[];
      nextCursor: string | null;
      summary: { sent: number };
    }>("admin.notifications.log", { limit: 10 }, admin.token);
    expect(page.items.length).toBeGreaterThan(0);
    for (const r of page.items) {
      expect(r).not.toHaveProperty("body");
      expect(r).not.toHaveProperty("title");
      expect(r.recipient).not.toMatch(/\d{5,}/);
    }
    if (page.nextCursor) {
      const next = await ok<{ items: NotifyLogRow[] }>(
        "admin.notifications.log",
        { limit: 10, cursor: page.nextCursor },
        admin.token,
      );
      expect(next.items[0]!.createdAt <= page.items.at(-1)!.createdAt).toBe(true);
      expect(next.items.some((x) => page.items.some((y) => y.id === x.id))).toBe(false);
    }
    const sms = await ok<{ items: NotifyLogRow[] }>(
      "admin.notifications.log",
      { channel: "sms", limit: 10 },
      admin.token,
    );
    expect(sms.items.every((r) => r.channel === "sms")).toBe(true);
    const sale = await ok<{ items: NotifyLogRow[] }>(
      "admin.notifications.log",
      { code: "admin.sale", limit: 10 },
      admin.token,
    );
    expect(sale.items.every((r) => r.label === "Sale alert (staff)")).toBe(true);
    expectError(await rpc("admin.notifications.log", { limit: 1000 }, admin.token), "BAD_REQUEST");
  });
});

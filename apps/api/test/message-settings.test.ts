import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AdminSettings, AlertRecipients, MessageTemplateRow } from "@toumun/contracts";
import { env } from "../src/env";
import {
  adminAlertEmails,
  clearMessageSettingsCache,
  templateIdFor,
} from "../src/lib/message-settings";
import { expectError, newCustomer, ok, q, rpc, signIn } from "./helpers";

/** Message settings in the database with env fallback (gaps P14): DLT/WhatsApp template ids and alert e-mails. */

const ADMIN_PHONE = "+919800000300";
let admin: string;
const envBefore = { alert: env.ADMIN_ALERT_EMAILS, placed: env.MSG91_ORDER_PLACED_TEMPLATE_ID };

beforeAll(async () => {
  admin = await signIn(ADMIN_PHONE);
});

afterAll(async () => {
  env.ADMIN_ALERT_EMAILS = envBefore.alert;
  env.MSG91_ORDER_PLACED_TEMPLATE_ID = envBefore.placed;
  await q(`delete from admin_alert_recipients`);
  await q(`delete from notification_templates`);
  clearMessageSettingsCache();
});

describe("admin alert recipients", () => {
  it("falls back to ADMIN_ALERT_EMAILS until admins save a list, and back again when it is cleared", async () => {
    env.ADMIN_ALERT_EMAILS = "ops@example.com, owner@example.com";
    clearMessageSettingsCache();
    expect(await adminAlertEmails()).toEqual(["ops@example.com", "owner@example.com"]);

    const saved = await ok<AlertRecipients>(
      "admin.updateAlertRecipients",
      { emails: ["Sales@Example.com", "sales@example.com", "night@example.com"] },
      admin,
    );
    expect(saved.emails.sort()).toEqual(["night@example.com", "sales@example.com"]);
    expect(saved.serverFallback).toEqual(["ops@example.com", "owner@example.com"]);
    expect((await adminAlertEmails()).sort()).toEqual(["night@example.com", "sales@example.com"]);

    const settings = await ok<AdminSettings>("admin.settings", {}, admin);
    expect(settings.alertRecipients.emails.sort()).toEqual([
      "night@example.com",
      "sales@example.com",
    ]);
    const audit = await q(`select 1 from audit_logs where action = 'settings.alert_recipients'`);
    expect(audit.length).toBeGreaterThan(0);

    await ok("admin.updateAlertRecipients", { emails: [] }, admin);
    expect(await adminAlertEmails()).toEqual(["ops@example.com", "owner@example.com"]);
  });

  it("refuses bad addresses and non-admins", async () => {
    expectError(
      await rpc("admin.updateAlertRecipients", { emails: ["not an email"] }, admin),
      "BAD_REQUEST",
    );
    const c = await newCustomer();
    expectError(await rpc("admin.updateAlertRecipients", { emails: [] }, c.token), "FORBIDDEN");
    expectError(await rpc("admin.updateMessageTemplates", { templates: [] }, c.token), "FORBIDDEN");
  });
});

describe("message templates", () => {
  it("a saved template id replaces the env value, and a blank one goes back to it", async () => {
    env.MSG91_ORDER_PLACED_TEMPLATE_ID = "env-order-placed";
    clearMessageSettingsCache();
    expect(await templateIdFor("order.placed")).toBe("env-order-placed");
    expect(await templateIdFor("order.delivered")).toBe(
      env.MSG91_DELIVERED_TEMPLATE_ID || undefined,
    );

    const rows = await ok<MessageTemplateRow[]>(
      "admin.updateMessageTemplates",
      {
        templates: [
          {
            code: "order.placed",
            channel: "sms",
            templateId: "65f0a1b2c3d4e5f6a7b8c9d0",
            dltTemplateId: "1107170000000000001",
          },
        ],
      },
      admin,
    );
    const placed = rows.find((r) => r.code === "order.placed")!;
    expect(placed).toMatchObject({
      templateId: "65f0a1b2c3d4e5f6a7b8c9d0",
      dltTemplateId: "1107170000000000001",
      serverFallback: "env-order-placed",
    });
    expect(await templateIdFor("order.placed")).toBe("65f0a1b2c3d4e5f6a7b8c9d0");
    expect(rows.some((r) => r.channel === "whatsapp" && r.code === "order.update")).toBe(true);

    await ok(
      "admin.updateMessageTemplates",
      { templates: [{ code: "order.placed", channel: "sms", templateId: "", dltTemplateId: "" }] },
      admin,
    );
    expect(await templateIdFor("order.placed")).toBe("env-order-placed");
    expect(await templateIdFor("order.update", "whatsapp")).toBe(env.WHATSAPP_ORDER_TEMPLATE);
  });

  it("refuses unknown kinds and odd characters", async () => {
    expectError(
      await rpc(
        "admin.updateMessageTemplates",
        { templates: [{ code: "no.such", channel: "sms", templateId: "abc", dltTemplateId: "" }] },
        admin,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.updateMessageTemplates",
        {
          templates: [
            { code: "order.placed", channel: "sms", templateId: "a b<c>", dltTemplateId: "" },
          ],
        },
        admin,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.updateMessageTemplates",
        {
          templates: [
            { code: "order.placed", channel: "sms", templateId: "abc", dltTemplateId: "12ab" },
          ],
        },
        admin,
      ),
      "BAD_REQUEST",
    );
  });
});

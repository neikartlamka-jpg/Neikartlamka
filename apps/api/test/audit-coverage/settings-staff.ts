import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { app } from "../../src/app";
import { clearMessageSettingsCache } from "../../src/lib/message-settings";
import { clearTemplateOverrideCache } from "../../src/lib/notification-templates";
import { clearPlatformConfigCache } from "../../src/lib/platform-config";
import { totpCode } from "../../src/lib/totp";
import { resetAdminSignInLimits } from "../../src/modules/admin/password-sign-in";
import { localityId, newCustomer, newPhone, ok, q } from "../helpers";
import { staffMember, type Ctx, type Group } from "./framework";
import { softPasskeyAttestation } from "./webauthn";

/**
 * Settings (business, money, orders, apps, COD, alerts, message templates, flags, delivery charges), notifications
 * (templates, test sends, broadcasts, sale alerts), system failures, staff management, the caller's own backup codes
 * and commission rules. Shared settings are saved with their current values (or changed and changed back), and the
 * settings tables are put back exactly as they were in teardown; everything else acts on people and shops made here.
 */

/** Settings tables a step writes to: copied in setup, written back in teardown. */
const SNAPSHOT_TABLES = ["settings", "admin_alert_recipients", "notification_templates", "feature_flags", "sale_alert_recipients"];

const ADMIN_ORIGIN = "http://localhost:3002";
const PASSWORD = "audit-coverage-password-1";

/** A staff member with a password and an authenticator, signed in through the real admin sign-in (as admin-backup-codes.test.ts). */
async function enrolledStaff() {
  resetAdminSignInLimits();
  const email = `audit-cov-${randomUUID().slice(0, 8)}@neikart.test`;
  const [u] = await q<{ id: string }>(`insert into users (name, email, email_verified, role) values ('Audit codes', $1, true, 'support') returning id`, [email]);
  await q(`insert into auth_accounts (account_id, provider_id, user_id, password) values ($1::text, 'credential', $1::uuid, $2)`, [u!.id, await hashPassword(PASSWORD)]);
  const cookies = new Map<string, string>();
  const post = async (path: string, body: unknown) => {
    const res = await app.request(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ADMIN_ORIGIN,
        "x-forwarded-for": `10.93.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`,
        cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
      },
      body: JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const eq = pair!.indexOf("=");
      cookies.set(pair!.slice(0, eq), pair!.slice(eq + 1));
    }
    if (res.status !== 200) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return res.json() as Promise<Record<string, unknown>>;
  };
  await post("/admin/auth/sign-in", { email, password: PASSWORD });
  const setup = (await post("/admin/auth/mfa/setup", { password: PASSWORD })) as { secret: string };
  await post("/admin/auth/mfa/confirm", { code: totpCode(setup.secret) });
  // The same session as a bearer token (the framework calls procedures with one).
  const [s] = await q<{ token: string }>(`select token from sessions where user_id = $1 and mfa_at is not null order by created_at desc limit 1`, [u!.id]);
  return { actor: { token: s!.token, id: u!.id }, secret: setup.secret };
}

const daysAhead = (d: number) => new Date(Date.now() + d * 24 * 3_600_000).toISOString();

export const group: Group = {
  name: "settings-staff",

  async setup(c: Ctx) {
    for (const t of SNAPSHOT_TABLES) c.fx[`snap:${t}`] = (await q<{ rows: unknown }>(`select coalesce(json_agg(t), '[]'::json) as rows from ${t} t`))[0]!.rows;

    // A fresh shop (draft: never sells), for commission rules and delivery charges.
    const phone = newPhone();
    const reg = await ok<{ sellerId: string }>(
      "admin.sellerAdmin.register",
      {
        ownerPhone: phone,
        ownerName: "Audit Settings Owner",
        business: { legalName: "Audit Settings Owner", displayName: "Audit Settings Shop", businessType: "individual", pan: "ABCPA1234K", panHolderName: "Audit Settings Owner" },
        shop: { name: `Audit Settings Shop ${phone.slice(-4)}`, ownerName: "Audit Settings Owner", phone, contactEmail: "audit-settings@example.com", line1: "Shop 3, Test Road", localityId: await localityId(), deliveryRadiusM: 2000, prepMinutes: 15 },
        payout: { method: "upi", holderName: "Audit Settings Owner", upiId: "auditsettings@okaxis" },
      },
      c.owner.token,
    );
    c.fx.sellerId = reg.sellerId;
    c.fx.storeId = (await q<{ id: string }>(`select id from stores where seller_id = $1`, [reg.sellerId]))[0]!.id;

    // An active commission rule for that shop (asked by the second admin, approved by the owner), for commission.end.
    const asked = await ok<{ ruleId: string; approvalId: string }>(
      "admin.commission.propose",
      { rule: { scope: "seller", sellerId: c.fx.sellerId, percentBps: 800 }, reason: "Audit coverage: a rule to end" },
      c.admin2.token,
    );
    await ok("admin.approvals.decide", { id: asked.approvalId, decision: "approve", note: "OK" }, c.owner.token);
    c.fx.activeRuleId = asked.ruleId;

    // Staff to act on, and a notifications admin for test sends and sale alerts (their own hourly test limit).
    c.fx.target = await staffMember("support", "Audit Target");
    c.fx.notifier = await staffMember("admin", "Audit Notifier");
    c.fx.codes = await enrolledStaff();

    // A customer who agreed to offers, alone in a made-up locality: the broadcast audience.
    c.fx.town = `Audit Town ${randomUUID().slice(0, 8)}`;
    const cust = await newCustomer();
    await q(`update addresses set locality = $1 where user_id = $2`, [c.fx.town, cust.userId]);
    await q(`insert into consents (user_id, purpose, notice_version, channel) values ($1, 'marketing', '1', 'web')`, [cust.userId]);

    // Failed rows for the system page: two failed messages to the second admin.
    const failed = () =>
      q<{ id: string }>(
        `insert into notifications (user_id, channel, template_code, title, body, status) values ($1, 'inapp', 'order.placed', 'Audit failed message', 'Audit body', 'failed') returning id`,
        [c.admin2.id],
      ).then((r) => r[0]!.id);
    c.fx.failedA = await failed();
    c.fx.failedB = await failed();

    // Current shared settings, saved back unchanged by the steps below.
    c.fx.settings = await ok("admin.settings", {}, c.owner.token);
    c.fx.platform = await ok("admin.platform.get", {}, c.owner.token);
  },

  steps: [
    // Settings: saved with the values they already have (each save is audited, changed or not).
    { path: "admin.updatePlatform", input: (c) => c.fx.settings.platform },
    { path: "admin.updateCod", input: (c) => c.fx.settings.cod },
    { path: "admin.updateAlertRecipients", input: (c) => ({ emails: c.fx.settings.alertRecipients.emails }) },
    { path: "admin.platform.saveBusiness", input: (c) => c.fx.platform.business },
    {
      path: "admin.platform.saveMoney",
      input: (c) => {
        const { paymentFeePending: _p, approvalLimitsPending: _l, ...money } = c.fx.platform.money;
        return money;
      },
    },
    {
      path: "admin.platform.saveOrders",
      input: (c) => ({ sellerAcceptMinutes: c.fx.platform.orders.sellerAcceptMinutes, lateDeliveryOffer: c.fx.platform.orders.lateDeliveryOffer }),
    },
    { path: "admin.platform.saveApps", input: (c) => c.fx.platform.apps },

    // Message template ids: a real change, then back to the server value (blank) — teardown restores any earlier row.
    { path: "admin.updateMessageTemplates", label: "set", input: () => ({ templates: [{ code: "order.placed", channel: "sms", templateId: "auditcov0000000000000001", dltTemplateId: "1107170000000000099" }] }) },
    { path: "admin.updateMessageTemplates", label: "clear", input: () => ({ templates: [{ code: "order.placed", channel: "sms", templateId: "", dltTemplateId: "" }] }) },

    // Notification wording: a change, then back to the default.
    { path: "admin.notifications.saveTemplate", label: "change", input: () => ({ code: "order.accepted", channel: "inapp", enabled: true, title: "Audit: {{store}} accepted {{orderNo}}" }) },
    { path: "admin.notifications.saveTemplate", label: "back to default", input: () => ({ code: "order.accepted", channel: "inapp", enabled: true }) },
    { path: "admin.notifications.testSend", as: (c) => c.fx.notifier, input: () => ({ code: "order.placed", channel: "inapp" }) },
    {
      path: "admin.notifications.createBroadcast",
      // A few days ahead (cancelled below), so it never counts against today's limit or reaches anyone.
      input: (c) => ({ title: "Audit coverage", body: "A broadcast that is cancelled at once.", channels: ["inapp"], segment: { localities: [c.fx.town] }, sendAt: daysAhead(5) }),
      after: (out: { id: string }, c) => {
        c.fx.broadcastId = out.id;
      },
    },
    { path: "admin.notifications.cancelBroadcast", input: (c) => ({ id: c.fx.broadcastId, reason: "Audit coverage" }) },

    // Sale alerts: put the notifier on the list, test, change, take them off; WhatsApp stays off.
    { path: "admin.saleAlerts.save", label: "add", input: (c) => ({ userId: c.fx.notifier.id, push: false, email: "off", sms: false, whatsapp: false }) },
    { path: "admin.saleAlerts.save", label: "update", input: (c) => ({ userId: c.fx.notifier.id, push: true, email: "off", sms: false, whatsapp: false }) },
    { path: "admin.saleAlerts.test", as: (c) => c.fx.notifier, input: () => ({}) },
    {
      path: "admin.saleAlerts.remove",
      // The last person can't be removed, and earlier files may have left the list at one: keep a second one on it
      // (teardown puts the list back as it was).
      input: async (c) => {
        await ok("admin.saleAlerts.save", { userId: c.admin2.id, push: false, email: "off", sms: false, whatsapp: false }, c.owner.token);
        return { userId: c.fx.notifier.id };
      },
    },
    { path: "admin.saleAlerts.setWhatsApp", input: () => ({ enabled: false, reason: "Audit coverage: still not approved" }) },
    // SMS kill switch: saved with nothing paused or blocked, so other files keep sending codes.
    {
      path: "admin.smsSafety.save",
      input: () => ({ paused: { signIn: false, stepUp: false, optional: false }, blockedPrefixes: [], reason: "Audit coverage: all normal" }),
    },

    // Feature flags: a new one, changed, then removed.
    { path: "admin.flags.save", label: "create", input: () => ({ flag: { key: "audit_coverage_flag", enabled: false }, isNew: true }) },
    { path: "admin.flags.save", label: "update", input: () => ({ flag: { key: "audit_coverage_flag", enabled: true, roles: ["superadmin"] } }) },
    { path: "admin.flags.remove", input: () => ({ key: "audit_coverage_flag", reason: "Audit coverage: not needed" }) },

    // Delivery charges on the fresh shop only.
    { path: "admin.updateStoreDelivery", input: (c) => ({ storeId: c.fx.storeId, deliveryFeePaise: 2500, freeDeliveryAbovePaise: 50000 }) },
    { path: "admin.saveDeliveryFeeRule", input: (c) => ({ scope: "store", storeId: c.fx.storeId, feePaise: 1500, freeAbovePaise: null, active: false }) },

    // System failures.
    { path: "admin.system.retry", input: (c) => ({ source: "notification", id: c.fx.failedA, reason: "Audit coverage: send again" }) },
    { path: "admin.system.discard", input: (c) => ({ source: "notification", id: c.fx.failedB, reason: "Audit coverage: not needed" }) },

    // The caller's own backup codes (a staff member enrolled above, never the owner).
    { path: "admin.security.regenerateBackupCodes", as: (c) => c.fx.codes.actor, input: (c) => ({ password: PASSWORD, code: totpCode(c.fx.codes.secret) }) },

    // The caller's own passkey: start (password + code; stores only a challenge), answer with a software passkey, remove.
    {
      path: "admin.security.passkeyAddFinish",
      as: (c) => c.fx.codes.actor,
      input: async (c) => {
        const start = await ok<{ options: Record<string, unknown> }>(
          "admin.security.passkeyAddStart",
          { name: "Audit laptop", password: PASSWORD, code: totpCode(c.fx.codes.secret) },
          c.fx.codes.actor.token,
        );
        return { response: softPasskeyAttestation(start.options, ADMIN_ORIGIN) };
      },
      after: (out: { passkey: { id: string } }, c) => {
        c.fx.passkeyId = out.passkey.id;
      },
    },
    { path: "admin.security.passkeyRemove", as: (c) => c.fx.codes.actor, input: (c) => ({ id: c.fx.passkeyId, password: PASSWORD }) },

    // Staff invitations.
    {
      path: "admin.staff.invite",
      input: () => ({ email: `audit-invite-${randomUUID().slice(0, 8)}@example.com`, name: "Audit Invitee", roles: ["support"] }),
      after: (out: { invite: { id: string } }, c) => {
        c.fx.inviteId = out.invite.id;
      },
    },
    { path: "admin.staff.resendInvite", input: (c) => ({ id: c.fx.inviteId }) },
    { path: "admin.staff.revokeInvite", input: (c) => ({ id: c.fx.inviteId, reason: "Audit coverage: sent by mistake" }) },

    // A staff member's access (the target made in setup).
    { path: "admin.staff.setRoles", input: (c) => ({ id: c.fx.target.id, roles: ["finance"], reason: "Audit coverage: moved team" }) },
    {
      path: "admin.staff.revokeSession",
      input: async (c) => ({ id: c.fx.target.id, sessionId: (await q<{ id: string }>(`select id from sessions where user_id = $1 limit 1`, [c.fx.target.id]))[0]!.id }),
    },
    { path: "admin.staff.revokeAllSessions", input: (c) => ({ id: c.fx.target.id, reason: "Audit coverage: lost laptop" }) },
    { path: "admin.staff.resetMfa", input: (c) => ({ id: c.fx.target.id, reason: "Audit coverage: lost phone" }) },
    { path: "admin.staff.deactivate", input: (c) => ({ id: c.fx.target.id, reason: "Audit coverage: left", confirmName: "Audit Target" }) },
    { path: "admin.staff.reactivate", input: (c) => ({ id: c.fx.target.id, reason: "Audit coverage: back" }) },

    // Commission on the fresh shop: ask to replace the active rule, withdraw that, then ask to end the rule.
    {
      path: "admin.commission.propose",
      // A replacement for the active rule (a second rule for the same shop would overlap it).
      input: (c) => ({ rule: { scope: "seller", sellerId: c.fx.sellerId, percentBps: 700 }, replacesId: c.fx.activeRuleId, reason: "Audit coverage: a lower rate" }),
      after: (out: { approvalId: string }, c) => {
        c.fx.proposalId = out.approvalId;
      },
    },
    { path: "admin.commission.withdraw", input: (c) => ({ approvalId: c.fx.proposalId }) },
    { path: "admin.commission.end", input: (c) => ({ id: c.fx.activeRuleId, reason: "Audit coverage: ending it" }) },
  ],

  async teardown(c: Ctx) {
    for (const t of SNAPSHOT_TABLES) {
      const rows = c.fx[`snap:${t}`];
      if (!rows) continue;
      await q(`delete from ${t}`);
      await q(`insert into ${t} select * from json_populate_recordset(null::${t}, $1::json)`, [JSON.stringify(rows)]);
    }
    clearMessageSettingsCache();
    clearTemplateOverrideCache();
    clearPlatformConfigCache();
    // admin-notifications.test.ts expects only its own test alert among the last minute's ones.
    if (c.fx.notifier) await q(`delete from notifications where template_code = 'admin.test' and user_id = $1`, [c.fx.notifier.id]);
    if (c.fx.sellerId) {
      await q(`update approval_requests set status = 'cancelled' where kind = 'commission_change' and status = 'pending' and payload->>'ruleId' in (select id::text from commission_rules where seller_id = $1)`, [c.fx.sellerId]);
      await q(`update commission_rules set status = 'retired' where seller_id = $1 and status <> 'retired'`, [c.fx.sellerId]);
    }
  },

  needsFlow: {},
};

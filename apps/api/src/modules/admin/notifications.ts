import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import { STAFF_ROLE_LABEL, STAFF_ROLES, type StaffRole } from "@toumun/auth";
import type {
  SmsSafetyState,
  BroadcastRow,
  BroadcastSegment,
  NotifyLogRow,
  NotifyTemplateChannel,
  NotifyTemplateRow,
  SaleAlertRecipient,
  TemplateApprovalStatus,
} from "@toumun/contracts";
import type { Db, Tx } from "../../db";
import { env } from "../../env";
import {
  audienceOf,
  BROADCAST_CODE,
  BROADCASTS_PER_DAY,
  broadcastsOnDay,
  PER_PERSON_HOURS,
  PER_RUN,
} from "../../lib/broadcasts";
import {
  clearMessageSettingsCache,
  savedAlertEmails,
  serverAlertEmails,
  templateDef,
  templateIdFor,
} from "../../lib/message-settings";
import {
  clearTemplateOverrideCache,
  isLocked,
  NOTIFY_EVENTS,
  notifyEvent,
  placeholders,
  render,
  savedTemplateRows,
} from "../../lib/notification-templates";
import {
  defaultCopy,
  featureEnabled,
  sendTestSaleAlert,
  WHATSAPP_FLAG,
  whatsappLive,
} from "../../lib/notify";
import { maskEmail, maskPhone } from "../../lib/pii";
import { WEB_PUSH_APP, webPushEnabled } from "../../lib/web-push";
import { clearSmsSafetyCache, SMS_SAFETY_KEY, smsSafety } from "../../lib/sms-safety";
import { todaySmsSpendPaise } from "../../lib/sms-budget";
import { badRequest, conflict, notFound, os, requireStaff } from "../../orpc";
import { audit, iso, isoOrNull } from "./audit";

/**
 * Marketing & website → Notifications (phase2plan.md 4.13). Contract: packages/contracts/src/admin-notifications.ts.
 * Message wording and switches per event × channel, test sends to oneself, customer broadcasts, the delivery log
 * and "Who is told about each sale". Everything needs notifications.manage and every change is audited.
 */

type Exec = Db | Tx;
const PERM = "notifications.manage" as const;
const WORDING_CHANNELS: NotifyTemplateChannel[] = ["inapp", "push", "email"];
const TESTS_PER_HOUR = 10;

const tooMany = (message: string) => new ORPCError("TOO_MANY_REQUESTS", { message });

// Templates ---------------------------------------------------------------------------------------------------------

async function templateRows(db: Exec): Promise<NotifyTemplateRow[]> {
  const saved = await savedTemplateRows(db, true);
  return NOTIFY_EVENTS.flatMap((e) =>
    e.channels.map((channel): NotifyTemplateRow => {
      const s = saved.get(`${channel}:${e.code}`);
      const provider = channel === "sms" || channel === "whatsapp";
      const def = provider ? templateDef(e.code, channel) : undefined;
      const copy = provider ? null : defaultCopy(e.code, e.sample);
      return {
        code: e.code,
        channel,
        locked: e.locked.includes(channel),
        enabled: s ? s.enabled || e.locked.includes(channel) : true,
        defaultTitle: copy?.title ?? null,
        defaultBody: copy?.body ?? null,
        title: provider ? null : (s?.title ?? null),
        body: provider ? null : (s?.body ?? null),
        templateId: provider ? s?.templateId || null : null,
        dltTemplateId: channel === "sms" ? (s?.dltTemplateId ?? null) : null,
        serverFallback: def?.envValue() || null,
        approvalStatus: provider
          ? ((s?.approvalStatus as TemplateApprovalStatus | null) ?? null)
          : null,
        updatedAt: s ? iso(s.updatedAt) : null,
      };
    }),
  );
}

const templates = os.admin.notifications.templates
  .use(requireStaff(PERM))
  .handler(async ({ context }) => ({
    events: NOTIFY_EVENTS.map(({ locked: _locked, ...e }) => e),
    rows: await templateRows(context.db),
  }));

/** Placeholders a piece of wording may use: the event's own, plus {{title}} / {{body}} (the default wording). */
const allowedVars = (code: string) =>
  new Set([...(notifyEvent(code)?.variables ?? []), "title", "body"]);

const saveTemplate = os.admin.notifications.saveTemplate
  .use(requireStaff(PERM))
  .handler(async ({ input, context }) => {
    const e = notifyEvent(input.code);
    if (!e || !e.channels.includes(input.channel))
      throw badRequest("That message doesn't go out on this channel.");
    if (!input.enabled && isLocked(input.code, input.channel))
      throw badRequest(
        "Customers need this message to finish their order or sign in, so it can't be switched off.",
      );
    const wording = WORDING_CHANNELS.includes(input.channel);
    const title = wording ? input.title?.trim() || null : null;
    const body = wording ? input.body?.trim() || null : null;
    const allowed = allowedVars(input.code);
    const unknown = [...placeholders(title ?? ""), ...placeholders(body ?? "")].filter(
      (v) => !allowed.has(v),
    );
    if (unknown.length)
      throw badRequest(
        `This message can't fill in ${[...new Set(unknown)].map((v) => `{{${v}}}`).join(", ")}. Use only ${[...allowed].map((v) => `{{${v}}}`).join(", ")}.`,
      );
    const templateId = wording ? "" : input.templateId?.trim() || "";
    const dlt = input.channel === "sms" ? input.dltTemplateId?.trim() || null : null;
    const approval = wording ? null : (input.approvalStatus ?? null);
    const isDefault = input.enabled && !title && !body && !templateId && !dlt && !approval;
    await context.db.transaction(async (tx) => {
      const was = await tx.execute<Record<string, unknown>>(sql`
        select template_id as "templateId", dlt_template_id as "dltTemplateId", title, body, approval_status as "approvalStatus", enabled
        from notification_templates where code = ${input.code} and channel = ${input.channel} for update`);
      const before = was.rows[0] ?? null;
      const after = isDefault
        ? null
        : {
            templateId,
            dltTemplateId: dlt,
            title,
            body,
            approvalStatus: approval,
            enabled: input.enabled,
          };
      if (JSON.stringify(before) === JSON.stringify(after)) return;
      if (after)
        await tx.execute(sql`
          insert into notification_templates (code, channel, template_id, dlt_template_id, title, body, approval_status, enabled, updated_by, updated_at)
          values (${input.code}, ${input.channel}, ${templateId}, ${dlt}, ${title}, ${body}, ${approval}, ${input.enabled}, ${context.user.id}, now())
          on conflict (code, channel) do update set template_id = excluded.template_id, dlt_template_id = excluded.dlt_template_id,
            title = excluded.title, body = excluded.body, approval_status = excluded.approval_status, enabled = excluded.enabled,
            updated_by = excluded.updated_by, updated_at = now()`);
      else
        await tx.execute(
          sql`delete from notification_templates where code = ${input.code} and channel = ${input.channel}`,
        );
      await audit(tx, context, {
        action: "notification_template.save",
        entityType: "notification_template",
        entityId: `${input.channel}:${input.code}`,
        before,
        after,
      });
    });
    clearTemplateOverrideCache();
    clearMessageSettingsCache();
    const row = (await templateRows(context.db)).find(
      (r) => r.code === input.code && r.channel === input.channel,
    );
    return row!;
  });

/** The wording for (event, channel) filled in with the sample values: input → saved → default. */
async function sampleCopy(
  db: Exec,
  code: string,
  channel: NotifyTemplateChannel,
  title?: string,
  body?: string,
) {
  const e = notifyEvent(code);
  if (!e || !e.channels.includes(channel))
    throw badRequest("That message doesn't go out on this channel.");
  if (channel === "sms" || channel === "whatsapp") {
    const id = (await templateIdFor(code, channel, db)) ?? null;
    const vars = e.variables.map((v) => (channel === "sms" ? `##${v}##` : `{{${v}}}`)).join(", ");
    return {
      title: e.label,
      body: id
        ? `Sent with the approved ${channel === "sms" ? "SMS" : "WhatsApp"} template "${id}", filled in with ${Object.entries(
            e.sample,
          )
            .map(([k, v]) => `${k} = ${v}`)
            .join(", ")}.`
        : `No ${channel === "sms" ? "SMS" : "WhatsApp"} template is set yet, so this message is only written to the server log. The approved template must use ${vars}.`,
      unknownVariables: [],
    };
  }
  const saved = (await savedTemplateRows(db)).get(`${channel}:${code}`);
  const def = defaultCopy(code, e.sample) ?? { title: e.label, body: e.description };
  const t = title ?? saved?.title ?? "";
  const b = body ?? saved?.body ?? "";
  const allowed = allowedVars(code);
  const unknownVariables = [
    ...new Set([...placeholders(t), ...placeholders(b)].filter((v) => !allowed.has(v))),
  ];
  const vars = { ...e.sample, title: def.title, body: def.body };
  return {
    title: (t.trim() && render(t, vars)) || def.title,
    body: (b.trim() && render(b, vars)) || def.body,
    unknownVariables,
  };
}

const preview = os.admin.notifications.preview
  .use(requireStaff(PERM))
  .handler(async ({ input, context }) =>
    sampleCopy(context.db, input.code, input.channel, input.title, input.body),
  );

const realEmail = (e: string | null) =>
  e && !/\.(local|invalid)$/i.test(e) && !e.includes("@phone.") ? e : null;

/** Sends one event with sample values to the signed-in staff member only. Queued for the worker (except in-app). */
const testSend = os.admin.notifications.testSend
  .use(requireStaff(PERM))
  .handler(async ({ input, context }) => {
    const { db } = context;
    const recent = await db.execute<{ n: number }>(sql`
      select count(*)::int as n from notifications where user_id = ${context.user.id} and template_code = 'admin.test'
        and created_at > now() - interval '1 hour'`);
    if ((recent.rows[0]?.n ?? 0) >= TESTS_PER_HOUR)
      throw tooMany(
        `You've sent ${TESTS_PER_HOUR} tests in the last hour. Try again a little later.`,
      );
    const me = (
      await db.execute<{ email: string | null; phone_number: string | null }>(
        sql`select email, phone_number from users where id = ${context.user.id}`,
      )
    ).rows[0]!;
    const copy = await sampleCopy(db, input.code, input.channel);
    const title = `[Test] ${copy.title}`.slice(0, 140);
    const href = "/marketing/notifications?tab=messages";
    let to: string;
    let meta: Record<string, unknown> | null = { testOf: input.code };
    if (input.channel === "inapp") to = "Your bell in the panel";
    else if (input.channel === "push") {
      if (!webPushEnabled())
        throw badRequest("Browser alerts aren't set up on the server yet (VAPID keys).");
      const has = await db.execute(
        sql`select 1 from devices where user_id = ${context.user.id} and app = ${WEB_PUSH_APP} limit 1`,
      );
      if (!has.rows[0])
        throw badRequest(
          "Turn on alerts in this browser first: Sale alerts → Alerts in this browser.",
        );
      to = "Browsers where you turned on alerts";
    } else if (input.channel === "email") {
      const e = realEmail(me.email);
      if (!e) throw badRequest("Your account has no email address to send the test to.");
      to = maskEmail(e)!;
    } else {
      if (!me.phone_number)
        throw badRequest("Your account has no phone number to send the test to.");
      if (input.channel === "whatsapp" && !(await featureEnabled(db, WHATSAPP_FLAG)))
        throw badRequest(
          "WhatsApp is switched off. Turn it on under Sale alerts once the Business account is approved.",
        );
      to = maskPhone(me.phone_number)!;
      if (input.channel === "sms") {
        const e = notifyEvent(input.code)!;
        meta = {
          ...meta,
          sms: { template: await templateIdFor(input.code, "sms", db), vars: e.sample },
        };
      }
    }
    await db.transaction(async (tx) => {
      await tx.execute(sql`
        insert into notifications (user_id, channel, template_code, title, body, href, status, meta)
        values (${context.user.id}, ${input.channel}, 'admin.test', ${title}, ${copy.body}, ${href},
          ${input.channel === "inapp" ? "sent" : "queued"}, ${meta ? JSON.stringify(meta) : null}::jsonb)`);
      await audit(tx, context, {
        action: "notification.test_send",
        entityType: "notification_template",
        entityId: `${input.channel}:${input.code}`,
        after: { channel: input.channel },
      });
    });
    return { channel: input.channel, to };
  });

// Broadcasts --------------------------------------------------------------------------------------------------------

const segmentLabel = (s: BroadcastSegment) => {
  const parts = [
    s.localities.length
      ? `Customers in ${s.localities.join(", ")}`
      : "All customers who agreed to offers",
  ];
  if (s.lastOrderWithinDays) parts.push(`ordered in the last ${s.lastOrderWithinDays} days`);
  if (s.noOrderForDays) parts.push(`no order for ${s.noOrderForDays} days`);
  return parts.join(" · ");
};

const normalSegment = (raw: unknown): BroadcastSegment => {
  const r = (raw ?? {}) as Partial<BroadcastSegment>;
  return {
    localities: Array.isArray(r.localities) ? r.localities : [],
    lastOrderWithinDays: r.lastOrderWithinDays ?? null,
    noOrderForDays: r.noOrderForDays ?? null,
  };
};

type BroadcastDb = {
  id: string;
  title: string;
  body: string;
  href: string | null;
  channels: string[];
  segment: unknown;
  status: BroadcastRow["status"];
  scheduled_at: Date | null;
  started_at: Date | null;
  finished_at: Date | null;
  recipient_count: number;
  sent: number;
  failed: number;
  created_by: string | null;
  created_at: Date;
};

const BROADCAST_SELECT = sql`
  select b.id, b.title, b.body, b.href, b.channels, b.segment, b.status, b.scheduled_at, b.started_at, b.finished_at,
    b.recipient_count, u.name as created_by, b.created_at,
    coalesce(c.sent, 0)::int as sent, coalesce(c.failed, 0)::int as failed
  from broadcasts b left join users u on u.id = b.created_by
  left join lateral (
    select count(*) filter (where n.status = 'sent') as sent, count(*) filter (where n.status = 'failed') as failed
    from notifications n where n.template_code = ${BROADCAST_CODE} and n.meta->>'broadcastId' = b.id::text
  ) c on true`;

const toBroadcast = (b: BroadcastDb): BroadcastRow => {
  const segment = normalSegment(b.segment);
  return {
    id: b.id,
    title: b.title,
    body: b.body,
    href: b.href,
    channels: b.channels.filter((c): c is "push" | "inapp" => c === "push" || c === "inapp"),
    segment,
    segmentLabel: segmentLabel(segment),
    status: b.status,
    scheduledAt: isoOrNull(b.scheduled_at),
    startedAt: isoOrNull(b.started_at),
    finishedAt: isoOrNull(b.finished_at),
    recipientCount: b.recipient_count,
    sentCount: b.sent,
    failedCount: b.failed,
    createdBy: b.created_by,
    createdAt: iso(b.created_at),
  };
};

async function loadBroadcast(db: Exec, id: string) {
  const r = await db.execute<BroadcastDb>(sql`${BROADCAST_SELECT} where b.id = ${id}`);
  if (!r.rows[0]) throw notFound("Broadcast");
  return toBroadcast(r.rows[0]);
}

const limitsNow = async (db: Exec) => ({
  perDay: BROADCASTS_PER_DAY,
  usedToday: await broadcastsOnDay(db, new Date()),
  perPersonHours: PER_PERSON_HOURS,
  perMinute: PER_RUN,
});

const broadcasts = os.admin.notifications.broadcasts
  .use(requireStaff(PERM))
  .handler(async ({ input, context }) => {
    const { db } = context;
    const [rows, localities, limits] = await Promise.all([
      db.execute<BroadcastDb>(sql`${BROADCAST_SELECT}
      ${input.status ? sql`where b.status = ${input.status}` : sql``}
      order by coalesce(b.scheduled_at, b.created_at) desc limit 100`),
      db.execute<{ name: string }>(sql`select distinct name from localities order by name`),
      limitsNow(db),
    ]);
    return {
      items: rows.rows.map(toBroadcast),
      limits,
      localities: localities.rows.map((l) => l.name),
    };
  });

const broadcastAudience = os.admin.notifications.broadcastAudience
  .use(requireStaff(PERM))
  .handler(async ({ input, context }) => audienceOf(context.db, input.segment));

const createBroadcast = os.admin.notifications.createBroadcast
  .use(requireStaff(PERM))
  .handler(async ({ input, context }) => {
    const now = Date.now();
    const at = input.sendAt ? new Date(input.sendAt) : new Date(now);
    if (at.getTime() < now - 60_000)
      throw badRequest("Choose a time in the future, or send it now.");
    if (at.getTime() > now + 30 * 86_400_000)
      throw badRequest("Broadcasts can be scheduled up to 30 days ahead.");
    const channels = [...new Set(input.channels)];
    return context.db.transaction(async (tx) => {
      // One at a time, so two staff members can't both take the last broadcast of the day.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('broadcasts.create'))`);
      if ((await broadcastsOnDay(tx, at)) >= BROADCASTS_PER_DAY)
        throw conflict(
          `There are already ${BROADCASTS_PER_DAY} broadcasts on that day. Customers who get too many messages switch them off, so pick another day.`,
        );
      const reach = await audienceOf(tx, input.segment, channels);
      if (reach.count === 0)
        throw badRequest(
          "Nobody in this group can get a broadcast right now. Customers must have agreed to offers, and each gets at most one a day.",
        );
      const ins = await tx.execute<{ id: string }>(sql`
        insert into broadcasts (title, body, href, channels, segment, status, scheduled_at, created_by)
        values (${input.title}, ${input.body}, ${input.href ?? null}, ${`{${channels.join(",")}}`}::text[], ${JSON.stringify(input.segment)}::jsonb,
          'scheduled', ${at.toISOString()}::timestamptz, ${context.user.id})
        returning id`);
      const row = await loadBroadcast(tx, ins.rows[0]!.id);
      await audit(tx, context, {
        action: "broadcast.create",
        entityType: "broadcast",
        entityId: row.id,
        after: {
          title: row.title,
          channels: row.channels,
          segment: row.segment,
          scheduledAt: row.scheduledAt,
          reach: reach.count,
        },
      });
      return row;
    });
  });

const cancelBroadcast = os.admin.notifications.cancelBroadcast
  .use(requireStaff(PERM))
  .handler(async ({ input, context }) =>
    context.db.transaction(async (tx) => {
      const r = await tx.execute<{ status: string }>(
        sql`select status from broadcasts where id = ${input.id} for update`,
      );
      const was = r.rows[0];
      if (!was) throw notFound("Broadcast");
      if (was.status !== "scheduled" && was.status !== "sending")
        throw conflict("Only a broadcast that hasn't finished going out can be cancelled.");
      await tx.execute(
        sql`update broadcasts set status = 'cancelled', finished_at = now(), updated_at = now() where id = ${input.id}`,
      );
      // Push copies not yet handed to the sender (quiet hours) stay unsent.
      await tx.execute(sql`
        update notifications set status = 'skipped' where template_code = ${BROADCAST_CODE} and status = 'queued' and meta->>'broadcastId' = ${input.id}`);
      await audit(tx, context, {
        action: "broadcast.cancel",
        entityType: "broadcast",
        entityId: input.id,
        before: { status: was.status },
        after: { status: "cancelled" },
        reason: input.reason,
      });
      return loadBroadcast(tx, input.id);
    }),
  );

// Delivery log ------------------------------------------------------------------------------------------------------

const ROLE_WORD: [RegExp, string][] = [
  [/(^|,)(superadmin|admin|support|finance|catalog)(,|$)/, "Staff"],
  [/(^|,)seller(,|$)/, "Shop"],
  [/(^|,)rider(,|$)/, "Rider"],
];
const roleWord = (role: string) => ROLE_WORD.find(([re]) => re.test(role))?.[1] ?? "Customer";

const EVENT_LABEL: Record<string, string> = {
  ...Object.fromEntries(NOTIFY_EVENTS.map((e) => [e.code, e.label])),
  "admin.test": "Test message",
  "admin.sale_digest": "Hourly sales email",
  [BROADCAST_CODE]: "Broadcast",
};

const log = os.admin.notifications.log
  .use(requireStaff(PERM))
  .handler(async ({ input, context }) => {
    const { db } = context;
    const [curAt, curId] = input.cursor?.split("|") ?? [];
    const cursorOk =
      curAt && curId && !Number.isNaN(Date.parse(curAt)) && /^[0-9a-f-]{36}$/i.test(curId);
    const r = await db.execute<{
      id: string;
      created_at: Date;
      template_code: string;
      channel: string;
      status: NotifyLogRow["status"];
      delivery_status: string | null;
      provider_message_id: string | null;
      name: string | null;
      role: string;
      phone_number: string | null;
    }>(sql`
    select n.id, n.created_at, n.template_code, n.channel, n.status, n.delivery_status, n.provider_message_id,
      u.name, u.role, u.phone_number
    from notifications n join users u on u.id = n.user_id
    where true
      ${input.channel ? sql`and n.channel = ${input.channel}` : sql``}
      ${input.status ? sql`and n.status = ${input.status}` : sql``}
      ${input.code ? sql`and n.template_code = ${input.code}` : sql``}
      ${cursorOk ? sql`and (n.created_at, n.id) < (${curAt}::timestamptz, ${curId}::uuid)` : sql``}
    order by n.created_at desc, n.id desc limit ${input.limit}`);
    const s = await db.execute<{ status: string; n: number }>(sql`
    select status, count(*)::int as n from notifications where created_at > now() - interval '24 hours' group by status`);
    const by = Object.fromEntries(s.rows.map((x) => [x.status, x.n]));
    const last = r.rows.at(-1);
    return {
      items: r.rows.map((x): NotifyLogRow => ({
        id: x.id,
        createdAt: iso(x.created_at),
        code: x.template_code,
        label: EVENT_LABEL[x.template_code] ?? x.template_code,
        channel: x.channel,
        status: x.status,
        deliveryStatus: x.delivery_status,
        providerMessageId: x.provider_message_id,
        // Never the full name, number or the message: the first letter and the last digits are enough to match a complaint.
        recipient: [
          roleWord(x.role),
          x.name?.trim() ? `${x.name.trim()[0]!.toUpperCase()}•••` : null,
          maskPhone(x.phone_number),
        ]
          .filter(Boolean)
          .join(" · "),
        role: roleWord(x.role),
      })),
      nextCursor:
        r.rows.length === input.limit && last ? `${iso(last.created_at)}|${last.id}` : null,
      summary: {
        sent: by.sent ?? 0,
        failed: by.failed ?? 0,
        queued: by.queued ?? 0,
        skipped: by.skipped ?? 0,
      },
    };
  });

// Sale alerts -------------------------------------------------------------------------------------------------------

const STAFF_RE = sql`(',' || u.role || ',') ~ ',(support|finance|catalog|admin|superadmin),'`;

function roleLabel(role: string): string {
  const roles = role.split(",") as StaffRole[];
  const top = [...STAFF_ROLES].reverse().find((r) => roles.includes(r));
  return top ? STAFF_ROLE_LABEL[top] : "Staff";
}

type RecipientDb = {
  user_id: string;
  name: string | null;
  role: string;
  email: string | null;
  phone_number: string | null;
  push: boolean;
  email_mode: SaleAlertRecipient["email"];
  sms: boolean;
  whatsapp: boolean;
  browsers: number;
  updated_at: Date;
};

const RECIPIENT_SELECT = sql`
  select u.id as user_id, u.name, u.role, u.email, u.phone_number, r.push, r.email as email_mode, r.sms, r.whatsapp, r.updated_at,
    (select count(*)::int from devices d where d.user_id = u.id and d.app = ${WEB_PUSH_APP}) as browsers
  from sale_alert_recipients r join users u on u.id = r.user_id`;

const toRecipient = (x: RecipientDb): SaleAlertRecipient => ({
  userId: x.user_id,
  name: x.name?.trim() || "Staff member",
  roleLabel: roleLabel(x.role),
  isOwner: /(^|,)superadmin(,|$)/.test(x.role),
  emailMasked: maskEmail(x.email),
  phoneMasked: maskPhone(x.phone_number),
  push: x.push,
  email: x.email_mode,
  sms: x.sms,
  whatsapp: x.whatsapp,
  pushBrowsers: x.browsers,
  updatedAt: iso(x.updated_at),
});

const getSaleAlerts = os.admin.saleAlerts.get
  .use(requireStaff(PERM))
  .handler(async ({ context }) => {
    const { db } = context;
    const [rows, candidates, extra, whatsapp, last] = await Promise.all([
      db.execute<RecipientDb>(sql`${RECIPIENT_SELECT} where not u.banned and ${STAFF_RE}
      order by (',' || u.role || ',' like '%,superadmin,%') desc, r.created_at`),
      db.execute<{ id: string; name: string | null; role: string }>(sql`
      select u.id, u.name, u.role from users u
      where ${STAFF_RE} and not u.banned and not exists (select 1 from sale_alert_recipients r where r.user_id = u.id)
      order by u.name limit 200`),
      savedAlertEmails(db),
      featureEnabled(db, WHATSAPP_FLAG),
      db.execute<{ sales: number; alerts: number; failed: number }>(sql`
      select (select count(*)::int from idempotency_keys where key like 'notify:admin.sale:%' and created_at > now() - interval '24 hours') as sales,
        count(*)::int as alerts, count(*) filter (where status = 'failed')::int as failed
      from notifications where template_code in ('admin.sale', 'admin.sale_digest') and created_at > now() - interval '24 hours'`),
    ]);
    return {
      recipients: rows.rows.map(toRecipient),
      candidates: candidates.rows.map((c) => ({
        userId: c.id,
        name: c.name?.trim() || "Staff member",
        roleLabel: roleLabel(c.role),
      })),
      extraEmails: extra,
      serverEmails: serverAlertEmails(),
      whatsapp: { enabled: whatsapp, connected: whatsappLive },
      pushReady: webPushEnabled(),
      smsReady: Boolean(env.MSG91_AUTH_KEY && (await templateIdFor("admin.sale", "sms", db))),
      emailReady: Boolean(env.SMTP_URL),
      last24h: last.rows[0] ?? { sales: 0, alerts: 0, failed: 0 },
    };
  });

const saveSaleAlert = os.admin.saleAlerts.save
  .use(requireStaff(PERM))
  .handler(async ({ input, context }) =>
    context.db.transaction(async (tx) => {
      const u = await tx.execute<{ id: string }>(
        sql`select u.id from users u where u.id = ${input.userId} and ${STAFF_RE} and not u.banned`,
      );
      if (!u.rows[0])
        throw badRequest("Only staff members can be told about sales. Add them under Staff first.");
      // Audit keys avoid "email" / "whatsapp": the audit log masks values under personal-looking keys.
      const was = await tx.execute<{ push: boolean; mail: string; sms: boolean; wa: boolean }>(
        sql`select push, email as mail, sms, whatsapp as wa from sale_alert_recipients where user_id = ${input.userId} for update`,
      );
      const after = { push: input.push, mail: input.email, sms: input.sms, wa: input.whatsapp };
      await tx.execute(sql`
      insert into sale_alert_recipients (user_id, push, email, sms, whatsapp, created_by, updated_at)
      values (${input.userId}, ${input.push}, ${input.email}, ${input.sms}, ${input.whatsapp}, ${context.user.id}, now())
      on conflict (user_id) do update set push = excluded.push, email = excluded.email, sms = excluded.sms,
        whatsapp = excluded.whatsapp, updated_at = now()`);
      await audit(tx, context, {
        action: was.rows[0] ? "sale_alert.update" : "sale_alert.add",
        entityType: "sale_alert_recipient",
        entityId: input.userId,
        before: was.rows[0] ?? null,
        after,
      });
      const r = await tx.execute<RecipientDb>(
        sql`${RECIPIENT_SELECT} where u.id = ${input.userId}`,
      );
      return toRecipient(r.rows[0]!);
    }),
  );

const removeSaleAlert = os.admin.saleAlerts.remove
  .use(requireStaff(PERM))
  .handler(async ({ input, context }) =>
    context.db.transaction(async (tx) => {
      // Locks the whole list, so two people removing at once can't empty it.
      const all = await tx.execute<{
        user_id: string;
        push: boolean;
        mail: string;
        sms: boolean;
        wa: boolean;
      }>(
        sql`select user_id, push, email as mail, sms, whatsapp as wa from sale_alert_recipients for update`,
      );
      const was = all.rows.find((r) => r.user_id === input.userId);
      if (!was) throw notFound("Person on the list");
      if (all.rows.length <= 1)
        throw conflict(
          "Someone must be told about each sale. Add another person before removing the last one.",
        );
      await tx.execute(sql`delete from sale_alert_recipients where user_id = ${input.userId}`);
      const { user_id: _u, ...before } = was;
      await audit(tx, context, {
        action: "sale_alert.remove",
        entityType: "sale_alert_recipient",
        entityId: input.userId,
        before,
        after: null,
      });
      return { ok: true as const };
    }),
  );

const testSaleAlert = os.admin.saleAlerts.test
  .use(requireStaff(PERM))
  .handler(async ({ context }) => {
    const { db } = context;
    const recent = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from notifications where user_id = ${context.user.id} and template_code = 'admin.test'
      and channel = 'inapp' and created_at > now() - interval '1 hour'`);
    if ((recent.rows[0]?.n ?? 0) >= TESTS_PER_HOUR)
      throw tooMany(
        `You've sent ${TESTS_PER_HOUR} tests in the last hour. Try again a little later.`,
      );
    const channels = await sendTestSaleAlert(db, context.user.id);
    if (!channels.length)
      throw badRequest(
        "You're not on the list of people told about each sale. Add yourself first, then test.",
      );
    await audit(db, context, {
      action: "sale_alert.test",
      entityType: "sale_alert_recipient",
      entityId: context.user.id,
      after: { channels },
    });
    return { channels };
  });

const setWhatsApp = os.admin.saleAlerts.setWhatsApp
  .use(requireStaff(PERM))
  .handler(async ({ input, context }) => {
    if (input.enabled && !whatsappLive)
      throw badRequest(
        "WhatsApp isn't connected yet. Once Meta approves the WhatsApp Business account, the developer adds its phone id and token; then you can switch it on here.",
      );
    return context.db.transaction(async (tx) => {
      const was = await featureEnabled(tx, WHATSAPP_FLAG);
      await tx.execute(sql`
      insert into feature_flags (key, description, enabled, updated_by, updated_at)
      values (${WHATSAPP_FLAG}, 'WhatsApp order updates and alerts (on once the WhatsApp Business account is approved).', ${input.enabled}, ${context.user.id}, now())
      on conflict (key) do update set enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = now()`);
      await audit(tx, context, {
        action: "feature_flag.update",
        entityType: "feature_flag",
        entityId: WHATSAPP_FLAG,
        before: { enabled: was },
        after: { enabled: input.enabled },
        reason: input.reason,
      });
      return { enabled: input.enabled };
    });
  });


// SMS kill switch ------------------------------------------------------------------------------------------------------

async function smsSafetyState(db: Db | Tx): Promise<SmsSafetyState> {
  clearSmsSafetyCache();
  const s = await smsSafety(db);
  const r = await db.execute<{ updated_at: Date | null }>(sql`select updated_at from settings where key = ${SMS_SAFETY_KEY}`);
  return {
    ...s,
    updatedAt: isoOrNull(r.rows[0]?.updated_at ?? null),
    todaySpendPaise: await todaySmsSpendPaise(),
    capPaise: Math.round(env.SMS_DAILY_CAP_RUPEES * 100),
  };
}

const getSmsSafety = os.admin.smsSafety.get
  .use(requireStaff(PERM))
  .handler(({ context }) => smsSafetyState(context.db));

const saveSmsSafety = os.admin.smsSafety.save
  .use(requireStaff(PERM))
  .handler(async ({ input, context }) => {
    const before = await smsSafety(context.db);
    const value = { paused: input.paused, blockedPrefixes: [...new Set(input.blockedPrefixes)] };
    await context.db.transaction(async (tx) => {
      await tx.execute(sql`
        insert into settings (key, value, updated_by) values (${SMS_SAFETY_KEY}, ${JSON.stringify(value)}::jsonb, ${context.user.id})
        on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`);
      await audit(tx, context, {
        action: "settings.sms_safety",
        entityType: "settings",
        entityId: SMS_SAFETY_KEY,
        before,
        after: value,
        reason: input.reason,
      });
    });
    return smsSafetyState(context.db);
  });

export const notificationsAdminRouter = {
  notifications: {
    templates,
    saveTemplate,
    preview,
    testSend,
    broadcasts,
    broadcastAudience,
    createBroadcast,
    cancelBroadcast,
    log,
  },
  smsSafety: {
    get: getSmsSafety,
    save: saveSmsSafety,
  },
  saleAlerts: {
    get: getSaleAlerts,
    save: saveSaleAlert,
    remove: removeSaleAlert,
    test: testSaleAlert,
    setWhatsApp,
  },
};

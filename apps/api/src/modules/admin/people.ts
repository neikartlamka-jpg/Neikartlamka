import { sql } from "drizzle-orm";
import { rolesOf } from "@toumun/auth";
import type { CodSettingsInput, PlatformSettings } from "@toumun/contracts";
import { badRequest, notFound, os, requireStaff } from "../../orpc";
import {
  clearMessageSettingsCache,
  savedAlertEmails,
  serverAlertEmails,
  templateDef,
  templateSettings,
} from "../../lib/message-settings";
import { CONTACT, DEFAULT_COD_SETTINGS } from "@toumun/domain";
import { maskEmail, maskPhone } from "../../lib/pii";
import { audit, iso, isoOrNull, num } from "./audit";
import { COUNTS_AS_SALE } from "./overview";

// Customers and riders -------------------------------------------------------

const customers = os.admin.customers
  .use(requireStaff("customers.view"))
  .handler(async ({ input, context }) => {
    const { db } = context;
    const like = input.q ? `%${input.q}%` : null;
    const digits = input.q?.replace(/\D/g, "") ?? "";
    const phoneLike = digits.length >= 4 ? `%${digits}%` : null;
    const filter =
      input.filter === "blocked"
        ? sql`and u.banned`
        : input.filter === "cod_blocked"
          ? sql`and u.cod_blocked`
          : input.filter === "test"
            ? sql`and u.is_test_user`
            : input.filter === "staff"
              ? sql`and u.role ~ '(^|,)\s*(support|finance|catalog|admin|superadmin)\s*(,|$)'`
              : sql``;
    // Name, email, phone digits, or an order / sub-order number the customer placed.
    const where = sql`(${like}::text is null or u.name ilike ${like} or u.email ilike ${like} or (${phoneLike}::text is not null and u.phone_number like ${phoneLike})
    or exists (select 1 from orders o where o.user_id = u.id and (o.order_no ilike ${like} or exists (select 1 from seller_orders so where so.order_id = o.id and so.sub_order_no ilike ${like})))) ${filter}`;
    const r = await db.execute<{
      id: string;
      name: string;
      phone_number: string | null;
      email: string;
      role: string;
      banned: boolean;
      cod_blocked: boolean;
      is_test_user: boolean;
      orders: number;
      spent: string;
      last_order_at: Date | null;
      created_at: Date;
    }>(sql`
    select u.id, u.name, u.phone_number, u.email, u.role, u.banned, u.cod_blocked, u.is_test_user, u.created_at,
      coalesce(x.orders, 0)::int as orders, coalesce(x.spent, 0) as spent, x.last_order_at
    from users u
    left join lateral (
      select count(distinct o.id) as orders, sum(so.total_paise) filter (where ${COUNTS_AS_SALE}) as spent, max(o.placed_at) as last_order_at
      from orders o join seller_orders so on so.order_id = o.id where o.user_id = u.id) x on true
    where ${where}
    order by x.last_order_at desc nulls last, u.created_at desc
    limit ${input.pageSize} offset ${(input.page - 1) * input.pageSize}`);
    const total = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from users u where ${where}`,
    );
    return {
      items: r.rows.map((u) => ({
        id: u.id,
        name: u.name || "No name yet",
        // Masked by default (phase2plan.md 2); the full value is a logged Reveal on the customer page.
        phone: maskPhone(u.phone_number),
        // Phone sign-ups get a placeholder address; only show real ones.
        email: maskEmail(u.email),
        roles: rolesOf(u.role),
        banned: u.banned,
        codBlocked: u.cod_blocked,
        isTestUser: u.is_test_user,
        orders: u.orders,
        spentPaise: num(u.spent),
        lastOrderAt: isoOrNull(u.last_order_at),
        joinedAt: iso(u.created_at),
      })),
      total: total.rows[0]!.n,
      page: input.page,
      pageSize: input.pageSize,
    };
  });

const riders = os.admin.riders.use(requireStaff("delivery.manage")).handler(async ({ context }) => {
  const r = await context.db.execute<{
    id: string;
    name: string;
    phone_number: string | null;
    on_duty: boolean | null;
    updated_at: Date | null;
    active: number;
    today: number;
    total: number;
    cash: string;
  }>(sql`
    select u.id, u.name, u.phone_number, rs.on_duty, rs.updated_at,
      (select count(*)::int from shipments sh join seller_orders so on so.id = sh.seller_order_id
        where sh.rider_user_id = u.id and so.status in ('ready_for_pickup', 'out_for_delivery', 'delivery_failed')) as active,
      (select count(*)::int from shipments sh where sh.rider_user_id = u.id and sh.delivered_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata') as today,
      (select count(*)::int from shipments sh where sh.rider_user_id = u.id and sh.delivered_at is not null) as total,
      (select coalesce(sum(c.amount_paise), 0) from cod_collections c where c.rider_user_id = u.id and c.deposited_at is null) as cash
    from users u left join rider_shifts rs on rs.user_id = u.id
    where ',' || u.role || ',' like '%,rider,%'
    order by rs.on_duty desc nulls last, u.name`);
  return r.rows.map((x) => ({
    id: x.id,
    name: x.name,
    phone: x.phone_number,
    onDuty: Boolean(x.on_duty),
    activeJobs: x.active,
    deliveredToday: x.today,
    deliveredTotal: x.total,
    cashInHandPaise: num(x.cash),
    lastSeenAt: isoOrNull(x.updated_at),
  }));
});

// Settings -------------------------------------------------------------------

const PLATFORM_DEFAULT: PlatformSettings = {
  legalName: "NEIKart",
  grievanceOfficer: "To be appointed",
  supportPhone: CONTACT.phone,
  supportEmail: CONTACT.email,
  address: CONTACT.address,
};

async function deliveryRows(db: Parameters<typeof audit>[0], storeId?: string) {
  const r = await db.execute<{
    id: string;
    name: string;
    locality: string;
    delivery_fee_paise: string;
    free_delivery_above_paise: string | null;
    min_order_paise: string;
    delivery_radius_m: number;
  }>(sql`
    select id, name, locality, delivery_fee_paise, free_delivery_above_paise, min_order_paise, delivery_radius_m from stores
    where deleted_at is null ${storeId ? sql`and id = ${storeId}` : sql``} order by name`);
  return r.rows.map((s) => ({
    storeId: s.id,
    name: s.name,
    locality: s.locality,
    deliveryFeePaise: num(s.delivery_fee_paise),
    freeDeliveryAbovePaise:
      s.free_delivery_above_paise === null ? null : num(s.free_delivery_above_paise),
    minOrderPaise: num(s.min_order_paise),
    deliveryRadiusM: s.delivery_radius_m,
  }));
}

const settings = os.admin.settings
  .use(requireStaff(["settings.manage", "delivery.manage", "notifications.manage"]))
  .handler(async ({ context }) => {
    const { db } = context;
    const r = await db.execute<{ key: string; value: Record<string, unknown>; updated_at: Date }>(
      sql`select key, value, updated_at from settings where key in ('platform', 'cod')`,
    );
    const get = (k: string) => r.rows.find((x) => x.key === k);
    const cod = {
      ...DEFAULT_COD_SETTINGS,
      feePaise: 0,
      ...(get("cod")?.value ?? {}),
    } as CodSettingsInput;
    return {
      // Only this form's fields: Settings → Business & support keeps more in the same row (admin.platform).
      platform: Object.fromEntries(
        Object.entries({ ...PLATFORM_DEFAULT, ...(get("platform")?.value ?? {}) }).filter(
          ([k]) => k in PLATFORM_DEFAULT,
        ),
      ) as PlatformSettings,
      cod: {
        enabled: cod.enabled,
        maxOrderPaise: cod.maxOrderPaise,
        feePaise: cod.feePaise,
        newAccountDays: cod.newAccountDays,
        maxOpenCodOrdersForNewAccounts: cod.maxOpenCodOrdersForNewAccounts,
        blockAfterRefusals: cod.blockAfterRefusals,
      },
      delivery: await deliveryRows(db),
      alertRecipients: { emails: await savedAlertEmails(db), serverFallback: serverAlertEmails() },
      messageTemplates: await templateSettings(db),
      updatedAt: Object.fromEntries(r.rows.map((x) => [x.key, iso(x.updated_at)])),
    };
  });

async function saveSetting(
  context: Parameters<typeof audit>[1] & { db: Parameters<typeof audit>[0] },
  key: string,
  value: object,
) {
  await context.db.transaction(async (tx) => {
    const before = await tx.execute<{ value: unknown }>(
      sql`select value from settings where key = ${key}`,
    );
    await tx.execute(sql`
      insert into settings (key, value, updated_by, updated_at) values (${key}, ${JSON.stringify(value)}::jsonb, ${context.user.id}, now())
      on conflict (key) do update set value = settings.value || excluded.value, updated_by = excluded.updated_by, updated_at = now()`);
    await audit(tx, context, {
      action: `settings.${key}`,
      entityType: "settings",
      entityId: key,
      before: before.rows[0]?.value ?? null,
      after: value,
    });
  });
}

const updatePlatform = os.admin.updatePlatform
  .use(requireStaff("settings.manage"))
  .handler(async ({ input, context }) => {
    await saveSetting(context, "platform", input);
    // The support address is every email's Reply-To (lib/message-settings.ts supportReplyTo).
    clearMessageSettingsCache();
    return input;
  });

const updateCod = os.admin.updateCod
  .use(requireStaff("settings.manage"))
  .handler(async ({ input, context }) => {
    await saveSetting(context, "cod", input);
    return input;
  });

/** Sale and operations alert e-mails go to this list; an empty list falls back to ADMIN_ALERT_EMAILS. */
const updateAlertRecipients = os.admin.updateAlertRecipients
  .use(requireStaff("notifications.manage"))
  .handler(async ({ input, context }) => {
    const emails = [...new Set(input.emails.map((e) => e.trim().toLowerCase()))];
    await context.db.transaction(async (tx) => {
      const before = await tx.execute<{ email: string }>(
        sql`select email from admin_alert_recipients order by email`,
      );
      await tx.execute(sql`delete from admin_alert_recipients`);
      for (const email of emails)
        await tx.execute(
          sql`insert into admin_alert_recipients (email, created_by) values (${email}, ${context.user.id})`,
        );
      await audit(tx, context, {
        action: "settings.alert_recipients",
        entityType: "settings",
        entityId: "alert_recipients",
        before: before.rows.map((x) => x.email),
        after: emails,
      });
    });
    clearMessageSettingsCache();
    return { emails: await savedAlertEmails(context.db), serverFallback: serverAlertEmails() };
  });

/** Provider template ids per message kind; a blank id removes the saved value (back to the server's env value). */
const updateMessageTemplates = os.admin.updateMessageTemplates
  .use(requireStaff("notifications.manage"))
  .handler(async ({ input, context }) => {
    for (const t of input.templates)
      if (!templateDef(t.code, t.channel)) throw badRequest(`Unknown message template ${t.code}.`);
    await context.db.transaction(async (tx) => {
      for (const t of input.templates) {
        const before = await tx.execute<{ template_id: string; dlt_template_id: string | null }>(
          sql`select template_id, dlt_template_id from notification_templates where code = ${t.code} and channel = ${t.channel}`,
        );
        const was = before.rows[0] ?? null;
        const now = t.templateId
          ? { template_id: t.templateId, dlt_template_id: t.dltTemplateId || null }
          : null;
        if (JSON.stringify(was) === JSON.stringify(now)) continue;
        if (now)
          await tx.execute(sql`
            insert into notification_templates (code, channel, template_id, dlt_template_id, updated_by, updated_at)
            values (${t.code}, ${t.channel}, ${now.template_id}, ${now.dlt_template_id}, ${context.user.id}, now())
            on conflict (code, channel) do update set template_id = excluded.template_id,
              dlt_template_id = excluded.dlt_template_id, updated_by = excluded.updated_by, updated_at = now()`);
        else
          await tx.execute(
            sql`delete from notification_templates where code = ${t.code} and channel = ${t.channel}`,
          );
        await audit(tx, context, {
          action: "settings.message_template",
          entityType: "notification_template",
          entityId: `${t.channel}:${t.code}`,
          before: was,
          after: now,
        });
      }
    });
    clearMessageSettingsCache();
    return templateSettings(context.db);
  });

/** Delivery charges are the admin's call, per shop: the fee and the order value above which delivery is free. */
const updateStoreDelivery = os.admin.updateStoreDelivery
  .use(requireStaff("delivery.manage"))
  .handler(async ({ input, context }) => {
    return context.db.transaction(async (tx) => {
      const before = await deliveryRows(tx, input.storeId);
      if (!before[0]) throw notFound("Shop");
      await tx.execute(sql`
      update stores set delivery_fee_paise = ${input.deliveryFeePaise}, free_delivery_above_paise = ${input.freeDeliveryAbovePaise}, updated_at = now()
      where id = ${input.storeId}`);
      const after = (await deliveryRows(tx, input.storeId))[0]!;
      await audit(tx, context, {
        action: "store.delivery_fee",
        entityType: "store",
        entityId: input.storeId,
        before: {
          deliveryFeePaise: before[0].deliveryFeePaise,
          freeDeliveryAbovePaise: before[0].freeDeliveryAbovePaise,
        },
        after: {
          deliveryFeePaise: after.deliveryFeePaise,
          freeDeliveryAbovePaise: after.freeDeliveryAbovePaise,
        },
      });
      return after;
    });
  });

export const peopleRouter = {
  customers,
  riders,
  settings,
  updatePlatform,
  updateCod,
  updateAlertRecipients,
  updateMessageTemplates,
  updateStoreDelivery,
};

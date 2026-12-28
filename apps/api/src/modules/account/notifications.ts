import { sql } from "drizzle-orm";
import { TICKET_TOPIC_LABEL } from "@toumun/contracts";
import type { NotificationPreferences } from "@toumun/contracts";
import { prefOn, TOPIC_INFO, topicChannels, topicsFor, type NotifyTopic, type SwitchableChannel } from "@toumun/domain";
import type { Db } from "../../db";
import { loadNotifyPrefs, reachFor } from "../../lib/notify";
import { badRequest, notFound, os, requireUser } from "../../orpc";
import { myTickets, openTicket, SHOP_DISPUTE } from "./support-desk";

async function unreadCount(db: Db, userId: string): Promise<number> {
  const r = await db.execute<{ n: number }>(sql`select count(*)::int as n from notifications where user_id = ${userId} and channel = 'inapp' and read_at is null`);
  return r.rows[0]?.n ?? 0;
}

const list = os.notifications.list.use(requireUser).handler(async ({ input, context }) => {
  const { db, user } = context;
  const r = await db.execute<{ id: string; template_code: string; title: string; body: string; href: string | null; read_at: Date | null; created_at: Date }>(sql`
    select id, template_code, title, body, href, read_at, created_at from notifications
    where user_id = ${user.id} and channel = 'inapp' and (not ${input.unreadOnly} or read_at is null)
    order by created_at desc limit ${input.limit}`);
  return {
    items: r.rows.map((n) => ({
      id: n.id,
      templateCode: n.template_code,
      title: n.title,
      body: n.body,
      href: n.href,
      readAt: n.read_at ? new Date(n.read_at).toISOString() : null,
      createdAt: new Date(n.created_at).toISOString(),
    })),
    unread: await unreadCount(db, user.id),
  };
});

const count = os.notifications.unreadCount.use(requireUser).handler(async ({ context }) => ({ unread: await unreadCount(context.db, context.user.id) }));

const markRead = os.notifications.markRead.use(requireUser).handler(async ({ input, context }) => {
  const { db, user } = context;
  await db.execute(sql`
    update notifications set read_at = now()
    where user_id = ${user.id} and channel = 'inapp' and read_at is null and id = any(${`{${input.ids.join(",")}}`}::uuid[])`);
  return { unread: await unreadCount(db, user.id) };
});

const markAllRead = os.notifications.markAllRead.use(requireUser).handler(async ({ context }) => {
  const { db, user } = context;
  await db.execute(sql`update notifications set read_at = now() where user_id = ${user.id} and channel = 'inapp' and read_at is null`);
  return { unread: 0 };
});

/** The settings grid: every topic for this audience, each channel's switch and whether it can reach the person. */
export async function notificationPreferences(db: Db, userId: string, audience: "customer" | "seller"): Promise<NotificationPreferences> {
  const [prefs, who] = await Promise.all([loadNotifyPrefs(db, userId), reachFor(db, userId, audience)]);
  if (!who) throw notFound("Account");
  return {
    audience,
    topics: topicsFor(audience).map((topic) => ({
      topic,
      label: TOPIC_INFO[topic].label,
      description: TOPIC_INFO[topic].description,
      locked: TOPIC_INFO[topic].locked,
      channels: topicChannels(topic).map((channel) => ({ channel, enabled: prefOn(prefs, topic, channel), available: who.reach[channel] })),
    })),
  };
}

/** Stores one switch. Locked topics (delivery code, payments, payouts) and channels a topic never uses are refused. */
export async function setNotificationPreference(db: Db, userId: string, topic: NotifyTopic, channel: SwitchableChannel, enabled: boolean) {
  if (TOPIC_INFO[topic].locked) throw badRequest("These messages are needed to complete your orders, so they can't be turned off.");
  if (!topicChannels(topic).includes(channel)) throw badRequest("This kind of message isn't sent that way.");
  await db.execute(sql`
    insert into notification_preferences (user_id, topic, channel, enabled) values (${userId}, ${topic}, ${channel}, ${enabled})
    on conflict (user_id, topic, channel) do update set enabled = excluded.enabled, updated_at = now()`);
}

const preferences = os.notifications.preferences
  .use(requireUser)
  .handler(({ input, context }) => notificationPreferences(context.db, context.user.id, input.audience));

const setPreference = os.notifications.setPreference.use(requireUser).handler(async ({ input, context }) => {
  const { db, user } = context;
  if (TOPIC_INFO[input.topic].audience !== input.audience) throw badRequest("That setting isn't available here.");
  await setNotificationPreference(db, user.id, input.topic, input.channel, input.enabled);
  return notificationPreferences(db, user.id, input.audience);
});

export const notificationsRouter = { list, unreadCount: count, markRead, markAllRead, preferences, setPreference };

// Report a problem ----------------------------------------------------------------

const report = os.support.report.use(requireUser).handler(async ({ input, context }) => {
  const { db, user } = context;
  // Five reports an hour is plenty for a person; more is a script.
  const recent = await db.execute<{ n: number }>(sql`select count(*)::int as n from support_tickets where user_id = ${user.id} and created_at > now() - interval '1 hour'`);
  if ((recent.rows[0]?.n ?? 0) >= 5) throw badRequest("You've sent several reports in the last hour. We'll reply to those first.");

  let sellerOrderId: string | null = null;
  let orderLine: string | null = null;
  if (input.sellerOrderId || input.orderId) {
    const r = await db.execute<{ id: string; order_no: string; sub_order_no: string; store_name: string }>(sql`
      select so.id, o.order_no, so.sub_order_no, st.name as store_name
      from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id
      where o.user_id = ${user.id} and (so.id = ${input.sellerOrderId ?? null}::uuid or (${input.sellerOrderId ?? null}::uuid is null and o.id = ${input.orderId ?? null}::uuid))
      order by so.sub_order_no limit 1`);
    const so = r.rows[0];
    if (!so) throw notFound("Order");
    sellerOrderId = so.id;
    orderLine = `Order: ${so.sub_order_no} (${so.store_name})`;
  }
  const topic = TICKET_TOPIC_LABEL[input.topic];
  const firstLine = input.message.split("\n")[0]!.slice(0, 80);
  return openTicket(db, {
    userId: user.id,
    kind: input.grievance ? "grievance" : "help",
    subject: `${topic}: ${firstLine}`,
    body: input.message,
    sellerOrderId,
    source: "report_problem",
    context: [orderLine, input.page ? `Page: ${input.page}` : null].filter((x): x is string => !!x),
  });
});

const tickets = os.support.tickets.use(requireUser).handler(({ context }) => myTickets(context.db, context.user.id));

const reply = os.support.reply.use(requireUser).handler(async ({ input, context }) => {
  const { db, user } = context;
  // The ticket's owner, or (on a dispute) a member of the shop it is about.
  const r = await db.execute<{ status: string; owner: boolean }>(sql`
    select t.status, t.user_id = ${user.id} as owner from support_tickets t
    where t.id = ${input.id} and (t.user_id = ${user.id} or ${SHOP_DISPUTE(user.id)})`);
  const t = r.rows[0];
  if (!t) throw notFound("Ticket");
  if (t.status === "closed") throw badRequest("This ticket is closed. Please report a new problem.");
  await db.execute(sql`insert into ticket_messages (ticket_id, author_id, author_role, body) values (${input.id}, ${user.id}, ${t.owner ? "customer" : "seller"}, ${input.message})`);
  // A reply on a resolved ticket reopens it.
  await db.execute(sql`update support_tickets set status = case when status = 'resolved' then 'open' else status end, updated_at = now() where id = ${input.id}`);
  return (await myTickets(db, user.id, input.id))[0]!;
});

export const supportRouter = { report, tickets, reply };

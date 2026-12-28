import { randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { ROLE_PERMISSIONS, TICKET_STATUS_LABEL, type MyTicket, type TicketStatus } from "@toumun/contracts";
import type { Db } from "../../db";
import { adminLink, env } from "../../env";
import { sendEmail } from "../../lib/notify";
import { reportProblemRecipients } from "../../lib/platform-config";
import { alertNewTicket } from "../../lib/admin-alerts";

/** Help tickets are acknowledged within a day and resolved within three; grievances follow the 48-hour / 30-day rule. */
const SLA = {
  help: { ackHours: 24, resolveHours: 72 },
  grievance: { ackHours: 48, resolveHours: 24 * 30 },
} as const;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** "T-261221-7K3Q": date plus four characters a customer can read out on the phone. */
export function ticketNumber(at = new Date()): string {
  const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "2-digit", month: "2-digit", day: "2-digit" }).format(at).replaceAll("-", "");
  let tail = "";
  for (let i = 0; i < 4; i++) tail += ALPHABET[randomInt(ALPHABET.length)];
  return `T-${d}-${tail}`;
}

export interface NewTicket {
  userId: string;
  subject: string;
  body: string;
  kind: "help" | "grievance";
  sellerOrderId?: string | null;
  /** Where it came from: app (default), report_problem, email, staff. */
  source?: string;
  /** Extra lines for the support team's email only (order number, page, contact). */
  context?: string[];
}

/** Opens a ticket with its first message and emails the support address. The email never fails the request. */
export async function openTicket(db: Db, t: NewTicket): Promise<{ id: string; ticketNo: string; acknowledgeBy: string; resolveBy: string }> {
  const sla = SLA[t.kind];
  let row: { id: string; ticket_no: string; acknowledge_by: Date; resolve_by: Date } | undefined;
  for (let attempt = 0; !row && attempt < 5; attempt++) {
    const r = await db.execute<{ id: string; ticket_no: string; acknowledge_by: Date; resolve_by: Date }>(sql`
      insert into support_tickets (ticket_no, user_id, seller_order_id, kind, subject, source, acknowledge_by, resolve_by)
      values (${ticketNumber()}, ${t.userId}, ${t.sellerOrderId ?? null}, ${t.kind}, ${t.subject}, ${t.source ?? "app"},
        now() + make_interval(hours => ${sla.ackHours}), now() + make_interval(hours => ${sla.resolveHours}))
      on conflict (ticket_no) do nothing
      returning id, ticket_no, acknowledge_by, resolve_by`);
    row = r.rows[0];
  }
  if (!row) throw new Error("Could not allocate a ticket number");
  await db.execute(sql`insert into ticket_messages (ticket_id, author_id, author_role, body) values (${row.id}, ${t.userId}, 'customer', ${t.body})`);

  const u = await db.execute<{ name: string; phone_number: string | null; email: string }>(sql`select name, phone_number, email from users where id = ${t.userId}`);
  const who = u.rows[0];
  // Settings → Business & support → "Who receives Report a problem emails" (else SUPPORT_EMAIL).
  const recipients = await reportProblemRecipients(db, env.SUPPORT_EMAIL);
  for (const to of recipients) {
    const text = [
      `${t.kind === "grievance" ? "Grievance" : "Help request"} ${row.ticket_no}: ${t.subject}`,
      "",
      t.body,
      "",
      `From: ${who?.name ?? "Unknown"} · ${who?.phone_number ?? "no phone"} · ${who?.email && !who.email.endsWith(".invalid") ? who.email : "no email"}`,
      ...(t.context ?? []),
      `Acknowledge by: ${new Date(row.acknowledge_by).toISOString()}`,
      `Open in the admin panel: ${adminLink(`/support?ticket=${row.id}`)}`,
    ].join("\n");
    try {
      await sendEmail(to, `[${row.ticket_no}] ${t.subject}`, text);
    } catch (e) {
      console.error("support email failed", row.ticket_no, e);
    }
  }
  // Grievances (legal requirement): the complainant gets a copy of the complaint with its ticket number.
  if (t.kind === "grievance" && who?.email && !/\.(invalid|local)$/i.test(who.email)) {
    const fmt = (d: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(d));
    try {
      await sendEmail(
        who.email,
        `Your complaint ${row.ticket_no}: ${t.subject}`,
        [
          `We've received your complaint. Your ticket number is ${row.ticket_no}.`,
          "",
          "Your complaint:",
          t.body,
          "",
          `We will acknowledge it by ${fmt(row.acknowledge_by)} and resolve it by ${fmt(row.resolve_by)}.`,
          `Follow it here: ${env.WEB_URL}/account/support`,
        ].join("\n"),
      );
    } catch (e) {
      console.error("grievance copy email failed", row.ticket_no, e instanceof Error ? e.message : e);
    }
  }
  await alertNewTicket(db, { id: row.id, ticketNo: row.ticket_no, subject: t.subject, kind: t.kind });
  return { id: row.id, ticketNo: row.ticket_no, acknowledgeBy: new Date(row.acknowledge_by).toISOString(), resolveBy: new Date(row.resolve_by).toISOString() };
}

type TicketRow = {
  id: string; ticket_no: string; subject: string; kind: "help" | "grievance" | "dispute"; status: TicketStatus; acknowledge_by: Date | null; resolve_by: Date | null;
  created_at: Date; updated_at: Date; order_id: string | null; order_no: string | null; sub_order_no: string | null; user_id: string | null;
};

/** Shop roles that can open orders (owner, manager, packer): the ones who see and answer the shop's disputes. */
const ORDER_ROLES = Object.entries(ROLE_PERMISSIONS)
  .filter(([, p]) => p.includes("orders"))
  .map(([r]) => r);

/** Disputes are one thread between the customer, the shop and support: the shop's order staff see and answer them too. */
export const SHOP_DISPUTE = (userId: string) => sql`(t.kind = 'dispute' and exists (
  select 1 from seller_orders dso join stores dst on dst.id = dso.store_id join seller_members dm on dm.seller_id = dst.seller_id
  where dso.id = t.seller_order_id and dm.user_id = ${userId} and dm.role = any(${`{${ORDER_ROLES.join(",")}}`}::text[])))`;

/** The customer's own tickets with the messages they may see (internal notes are left out). */
export async function myTickets(db: Db, userId: string, onlyId?: string): Promise<MyTicket[]> {
  const r = await db.execute<TicketRow>(sql`
    select t.id, t.ticket_no, t.subject, t.kind, t.status, t.acknowledge_by, t.resolve_by, t.created_at, t.updated_at,
      o.id as order_id, o.order_no, so.sub_order_no, t.user_id
    from support_tickets t left join seller_orders so on so.id = t.seller_order_id left join orders o on o.id = so.order_id
    where (t.user_id = ${userId} or ${SHOP_DISPUTE(userId)}) and (${onlyId ?? null}::uuid is null or t.id = ${onlyId ?? null}::uuid)
    order by t.created_at desc limit 100`);
  if (!r.rows.length) return [];
  const m = await db.execute<{ id: string; ticket_id: string; body: string; author_id: string | null; author_role: string | null; created_at: Date }>(sql`
    select id, ticket_id, body, author_id, author_role, created_at from ticket_messages
    where not is_internal and ticket_id = any(${`{${r.rows.map((x) => x.id).join(",")}}`}::uuid[]) order by created_at`);
  return r.rows.map((t) => ({
    id: t.id,
    ticketNo: t.ticket_no,
    subject: t.subject,
    kind: t.kind,
    status: t.status,
    statusLabel: TICKET_STATUS_LABEL[t.status],
    order: t.order_id && t.order_no && t.sub_order_no ? { id: t.order_id, orderNo: t.order_no, subOrderNo: t.sub_order_no } : null,
    acknowledgeBy: t.acknowledge_by ? new Date(t.acknowledge_by).toISOString() : null,
    resolveBy: t.resolve_by ? new Date(t.resolve_by).toISOString() : null,
    createdAt: new Date(t.created_at).toISOString(),
    updatedAt: new Date(t.updated_at).toISOString(),
    messages: m.rows
      .filter((x) => x.ticket_id === t.id)
      .map((x) => {
        // On older messages the role is unknown: the ticket owner wrote theirs, everything else came from support.
        const role = (x.author_role ?? (x.author_id && x.author_id === t.user_id ? "customer" : "staff")) as "customer" | "seller" | "staff" | "system";
        return {
          id: x.id,
          body: x.body,
          // "Not from me": on a dispute the shop's and the customer's messages both read as the other side.
          fromSupport: x.author_id !== userId && (role === "staff" || role === "system" || x.author_role === null),
          authorRole: x.author_role ? role : null,
          createdAt: new Date(x.created_at).toISOString(),
        };
      }),
  }));
}

export const DELETION_SUBJECT = "Account deletion request";

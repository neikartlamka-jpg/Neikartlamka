/**
 * Development only: realistic demo data for the admin Customers and Customer care pages (phase2plan.md 4.5, 4.6,
 * 4.12). Safe to run again: every row is keyed (fixed ticket numbers, storage keys, review text) and skipped when
 * it already exists. Uses existing seeded customers, shops and delivered orders; it never creates accounts.
 *
 *   pnpm --filter @toumun/api care:demo
 *
 * Adds: four grievances (one close to its 48-hour reply deadline, one past it, one escalated, one resolved), two
 * disputes with a customer / shop / support thread and evidence photos, four privacy requests (one of each kind
 * plus a finished one), a customer with cash on delivery turned off, a test account, three reviews that use a
 * flagged word (one with a shop reply, one reported by the shop) and the review word list.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { db } from "../src/db";
import { env } from "../src/env";
import { putObject } from "../src/lib/storage";
import { refreshRatings } from "../src/modules/account/extras";

if (env.NODE_ENV === "production") {
  console.error("care:demo is for development only.");
  process.exit(1);
}

type Row = Record<string, unknown>;
const one = async <T extends Row>(q: ReturnType<typeof sql>): Promise<T | undefined> => (await db.execute<T>(q)).rows[0];
const H = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * H);
const log: string[] = [];

/** A seeded customer by phone; the script skips what depends on a missing one. */
async function customer(phone: string) {
  return one<{ id: string; name: string }>(sql`select id, name from users where phone_number = ${phone}`);
}
const support = await one<{ id: string }>(sql`select id from users where email = 'support@demo.neikart.test'`);
const owner = await one<{ id: string }>(sql`select id from users where role like '%superadmin%' order by created_at limit 1`);
const staffId = support?.id ?? owner?.id ?? null;

// Customer flags --------------------------------------------------------------------------------------------------
const codOff = await customer("+919700000003");
if (codOff) {
  await db.execute(sql`update users set cod_blocked = true,
    cod_block_reason = coalesce(cod_block_reason, 'Refused 3 cash orders at the door in December')
    where id = ${codOff.id} and cod_blocked = false`);
  log.push(`COD off: ${codOff.name}`);
}
const tester = await customer("+919876543210");
if (tester) {
  await db.execute(sql`update users set is_test_user = true where id = ${tester.id}`);
  log.push(`Test account: ${tester.name}`);
}

// Tickets -----------------------------------------------------------------------------------------------------------
interface Msg { role: "customer" | "seller" | "staff"; author: string | null; body: string; hoursAgo: number; internal?: boolean; photos?: string[] }
interface Ticket {
  no: string;
  kind: "grievance" | "dispute";
  userId: string;
  sellerOrderId?: string | null;
  subject: string;
  hoursAgo: number;
  status: "open" | "acknowledged" | "resolved";
  ackHoursAfter?: number;
  escalateHoursAfter?: number;
  resolveHoursAfter?: number;
  outcome?: string;
  source?: string;
  messages: Msg[];
}

async function ticket(t: Ticket) {
  const exists = await one(sql`select 1 from support_tickets where ticket_no = ${t.no}`);
  if (exists) return log.push(`(kept) ${t.no}`);
  const ackH = t.kind === "grievance" ? 48 : 24;
  const resH = t.kind === "grievance" ? 24 * 30 : 72;
  const created = ago(t.hoursAgo);
  const at = (h: number | undefined) => (h === undefined ? null : new Date(created.getTime() + h * H));
  const row = await one<{ id: string }>(sql`
    insert into support_tickets (ticket_no, user_id, seller_order_id, kind, subject, status, source, created_at, updated_at,
      acknowledge_by, resolve_by, acknowledged_at, escalated_at, resolved_at, assigned_to, outcome)
    values (${t.no}, ${t.userId}, ${t.sellerOrderId ?? null}, ${t.kind}, ${t.subject}, ${t.status}, ${t.source ?? "app"},
      ${created}, ${ago(Math.min(...t.messages.map((m) => m.hoursAgo)))},
      ${new Date(created.getTime() + ackH * H)}, ${new Date(created.getTime() + resH * H)},
      ${at(t.ackHoursAfter)}, ${at(t.escalateHoursAfter)}, ${at(t.resolveHoursAfter)},
      ${t.ackHoursAfter !== undefined ? staffId : null}, ${t.outcome ?? null})
    returning id`);
  for (const m of t.messages) {
    await db.execute(sql`
      insert into ticket_messages (ticket_id, author_id, author_role, body, is_internal, media_ids, created_at)
      values (${row!.id}, ${m.author}, ${m.role}, ${m.body}, ${m.internal ?? false}, ${JSON.stringify(m.photos ?? [])}::jsonb, ${ago(m.hoursAgo)})`);
  }
  log.push(`${t.kind} ${t.no}`);
}

/** A private evidence photo on a shop order (same storage as customers' return photos). */
async function evidencePhoto(sellerOrderId: string, uploadedBy: string, demoKey: string, n: number): Promise<string | null> {
  const key = `returns/demo-care-${demoKey}-${n}.webp`;
  const found = await one<{ id: string }>(sql`select id from media where storage_key = ${key}`);
  if (found) return found.id;
  const file = join(env.MEDIA_DIR || new URL("../.media", import.meta.url).pathname, "demo", demoKey, "800.webp");
  const data = await readFile(file).catch(() => null);
  if (!data) return null;
  await putObject("kyc", key, data, "image/webp");
  const m = await one<{ id: string }>(sql`
    insert into media (owner_type, owner_id, uploaded_by, storage_key, mime, bytes, status, created_at)
    values ('return', ${sellerOrderId}, ${uploadedBy}, ${key}, 'image/webp', ${data.length}, 'ready', ${ago(30)}) returning id`);
  return m!.id;
}

const thangboi = await customer("+919700000077");
const hmar2 = await customer("+919700000002");
const hmar4 = await customer("+919700000004");
const joseph = await customer("+919800000002");
const grace = await customer("+919800000404");
const mary = await customer("+919800000400");
const paominlal = await customer("+919800000403");
const esther = await customer("+919800000402");
const thangminlen = await customer("+919800000401");

/** A customer's delivered shop order with the shop owner, for disputes. */
async function delivered(userId: string, store: string) {
  return one<{ id: string; sub_order_no: string; seller_user: string | null }>(sql`
    select so.id, so.sub_order_no,
      (select sm.user_id from seller_members sm where sm.seller_id = st.seller_id order by (sm.role = 'owner') desc limit 1) as seller_user
    from seller_orders so join orders o on o.id = so.order_id join stores st on st.id = so.store_id
    where o.user_id = ${userId} and so.status = 'delivered' order by (st.name = ${store}) desc, so.created_at limit 1`);
}
async function anyOrder(userId: string) {
  return one<{ id: string; sub_order_no: string }>(sql`
    select so.id, so.sub_order_no from seller_orders so join orders o on o.id = so.order_id
    where o.user_id = ${userId} order by so.created_at desc limit 1`);
}

if (thangboi) {
  const so = await anyOrder(thangboi.id);
  await ticket({
    no: "G-261223-DM01", kind: "grievance", userId: thangboi.id, sellerOrderId: so?.id, hoursAgo: 38, status: "open",
    subject: "Refund not received for a cancelled order",
    messages: [{ role: "customer", author: thangboi.id, hoursAgo: 38, body: `I cancelled ${so?.sub_order_no ?? "my order"} a week ago and paid by UPI, but the money hasn't come back to my account. Please check.` }],
  });
}
if (hmar2) {
  await ticket({
    no: "G-261222-DM02", kind: "grievance", userId: hmar2.id, hoursAgo: 60, status: "open",
    subject: "Delivery partner was rude at the door",
    messages: [{ role: "customer", author: hmar2.id, hoursAgo: 60, body: "The delivery partner shouted at my mother when she asked him to wait two minutes. This is not acceptable." }],
  });
}
if (joseph) {
  await ticket({
    no: "G-261215-DM03", kind: "grievance", userId: joseph.id, hoursAgo: 24 * 10, status: "acknowledged",
    ackHoursAfter: 6, escalateHoursAfter: 24 * 4, subject: "Charged twice for one order",
    messages: [
      { role: "customer", author: joseph.id, hoursAgo: 24 * 10, body: "My card was charged twice for the same order on 15 Dec. Both amounts show in my bank statement." },
      { role: "staff", author: staffId, hoursAgo: 24 * 10 - 6, body: "Thank you for telling us. We're checking with the payment company and will update you within 3 working days." },
      { role: "staff", author: staffId, hoursAgo: 24 * 6, internal: true, body: "Payment company says the second charge is a hold, not a capture. Escalated so the grievance officer can confirm with the bank." },
    ],
  });
}
if (grace) {
  await ticket({
    no: "G-261201-DM04", kind: "grievance", userId: grace.id, hoursAgo: 24 * 24, status: "resolved",
    ackHoursAfter: 3, resolveHoursAfter: 24 * 5, subject: "My review was removed without a reason",
    messages: [
      { role: "customer", author: grace.id, hoursAgo: 24 * 24, body: "I wrote an honest review and it disappeared the next day. Why?" },
      { role: "staff", author: staffId, hoursAgo: 24 * 19, body: "Decision: Your review was hidden because it included a phone number. We've restored it with the number removed." },
    ],
  });
}

for (const [who, no, demoKey, subject, story, reply] of [
  [thangboi, "D-261222-DM01", "tea", "Tea leaves arrived damp and smelling of mould", "The packet was wet inside and the leaves smell bad. I can't drink this. I want my money back.", "The packet was sealed when we handed it over. The rain that day may have caused this. We can send a new packet."],
  [hmar4, "D-261218-DM02", "sandals", "Sandal sole came off after two days", "I wore the sandals twice and the sole on the left one came off completely. The shop says it's wear and tear.", "These are handmade. We can repair them free of charge if she sends them back."],
] as const) {
  if (!who) continue;
  const so = await delivered(who.id, demoKey === "tea" ? "Ruati General Store" : "Kap Footwear & Fashion");
  if (!so) continue;
  const photos = (await Promise.all([demoKey, demoKey === "tea" ? "greens" : "sneakers"].map((k, n) => evidencePhoto(so.id, who.id, k, n + 1)))).filter((x): x is string => !!x);
  const resolved = no === "D-261218-DM02";
  await ticket({
    no, kind: "dispute", userId: who.id, sellerOrderId: so.id, source: "staff",
    hoursAgo: resolved ? 24 * 6 : 30, status: resolved ? "resolved" : "acknowledged",
    ackHoursAfter: 4, resolveHoursAfter: resolved ? 60 : undefined, outcome: resolved ? "replacement" : undefined,
    subject,
    messages: [
      { role: "customer", author: who.id, hoursAgo: resolved ? 24 * 6 : 30, body: story, photos },
      { role: "seller", author: so.seller_user, hoursAgo: resolved ? 24 * 5 : 24, body: reply },
      { role: "staff", author: staffId, hoursAgo: resolved ? 24 * 5 - 2 : 22, internal: true, body: "Photos match the complaint. Asked the shop for their packing photo." },
      ...(resolved
        ? [{ role: "staff" as const, author: staffId, hoursAgo: 24 * 3 + 12, body: "Decision: Replacement sent. The shop will send a new pair; the courier collects the old pair at the same time." }]
        : [{ role: "staff" as const, author: staffId, hoursAgo: 20, body: "We've seen the photos and asked the shop for their side. We'll decide by tomorrow evening." }]),
    ],
  });
}

// Privacy requests ------------------------------------------------------------------------------------------------
async function dataRequest(u: { id: string; name: string } | undefined, kind: string, source: string, daysAgo: number, details: string, extra: { status?: string; resolution?: string; completedDaysAgo?: number } = {}) {
  if (!u) return;
  const exists = await one(sql`select 1 from data_requests where user_id = ${u.id} and kind = ${kind} and details = ${details}`);
  if (exists) return log.push(`(kept) ${kind} request for ${u.name}`);
  const created = ago(daysAgo * 24);
  const status = extra.status ?? "open";
  await db.execute(sql`
    insert into data_requests (user_id, kind, status, details, source, due_at, handled_by, resolution, completed_at, created_at, updated_at)
    values (${u.id}, ${kind}, ${status}, ${details}, ${source}, ${new Date(created.getTime() + 30 * 24 * H)},
      ${status === "open" ? null : staffId}, ${extra.resolution ?? null},
      ${extra.completedDaysAgo === undefined ? null : ago(extra.completedDaysAgo * 24)}, ${created}, ${created})`);
  log.push(`${kind} request for ${u.name}`);
}
await dataRequest(joseph, "export", "email", 2, "Emailed support asking for a copy of everything we hold about him. Replied from the email on his account.");
await dataRequest(thangminlen, "deletion", "app", 27, "Asked from the account settings. Reason: moving abroad, won't use the app any more.", { status: "in_progress" });
await dataRequest(grace, "correction", "phone", 33, "Called to say her name is spelt wrong: it should be “Grace Vaiphei”. Confirmed with an OTP on her registered phone.");
await dataRequest(mary, "export", "app", 40, "Asked for a copy of her data from the app.", { status: "completed", resolution: "Sent the data file to her verified email.", completedDaysAgo: 35 });

// Reviews: word list, flagged reviews, a shop report --------------------------------------------------------------
for (const [word, reason] of [
  ["scam", "Accuses the shop of fraud: check before it stays up"],
  ["fake", "Claims of counterfeit goods need a look"],
  ["fraud", null],
  ["whatsapp", "People share phone numbers this way"],
] as const) {
  await db.execute(sql`
    insert into prohibited_keywords (keyword, scope, reason, created_by) values (${word}, 'review', ${reason}, ${owner?.id ?? null})
    on conflict (keyword, scope) do nothing`);
}
log.push("Review word list");

const products = (await db.execute<{ id: string; seller_user: string | null }>(sql`
  select p.id, (select sm.user_id from seller_members sm where sm.seller_id = st.seller_id order by (sm.role = 'owner') desc limit 1) as seller_user
  from products p join stores st on st.id = p.store_id
  where p.status = 'active' and p.deleted_at is null order by p.created_at limit 3`)).rows;
const demoReviews = [
  [paominlal, 1, "Total scam. The packet weighed much less than the listing says. Message me on WhatsApp if you want proof.", "We're sorry. Every packet is weighed before dispatch. We've offered a free replacement."],
  [mary, 2, "The seller is a fraud, asked me to pay ₹50 extra in cash to the delivery boy.", null],
  [esther, 3, "The listing photos look fake, the real product looks quite different. Quality is okay.", "Thanks for the feedback. We'll add daylight photos this week."],
] as const;
for (const [i, [who, rating, body, reply]] of demoReviews.entries()) {
  const p = products[i];
  if (!who || !p) continue;
  let r = await one<{ id: string }>(sql`select id from reviews where user_id = ${who.id} and body = ${body}`);
  if (!r) {
    r = await one<{ id: string }>(sql`
      insert into reviews (product_id, user_id, rating, body, author_name, status, seller_reply, created_at)
      values (${p.id}, ${who.id}, ${rating}, ${body}, ${who.name}, 'published', ${reply}, ${ago(24 * (i + 2))}) returning id`);
    await refreshRatings(db, p.id);
  }
  if (rating === 2 && p.seller_user) {
    await db.execute(sql`
      insert into review_reports (review_id, reporter_id, reporter_role, reason, note, created_at)
      values (${r!.id}, ${p.seller_user}, 'seller', 'fake', 'We never ask for extra cash. This customer did not order from us.', ${ago(20)})
      on conflict (review_id, reporter_id) do nothing`);
  }
}
log.push("Flagged reviews and a shop report");

console.info(`care:demo done\n- ${log.join("\n- ")}`);
process.exit(0);

import { sql } from "drizzle-orm";
import type { Db } from "../db";
import { adminLink } from "../env";
import { adminAlertEmails } from "./message-settings";
import { sendEmail } from "./notify";

/**
 * Staff alerts that need no SMS (phase1plan.md 9.6, "Admin / staff" row): a new seller application, a product
 * waiting for approval, a new complaint. Each admin gets an in-app row (the panel's bell); the alert e-mail list
 * gets a copy. Never throws: an alert must not fail the seller's or customer's action.
 */
export async function alertStaff(
  db: Db,
  msg: { templateCode: string; title: string; body: string; href: string },
  opts: { email?: boolean } = {},
): Promise<void> {
  try {
    await db.execute(sql`
      insert into notifications (user_id, channel, template_code, title, body, href, status)
      select id, 'inapp', ${msg.templateCode}, ${msg.title}, ${msg.body}, ${msg.href}, 'sent' from users
      where ',' || role || ',' like '%,admin,%' or ',' || role || ',' like '%,superadmin,%'`);
    if (opts.email === false) return;
    const emails = await adminAlertEmails(db);
    for (const to of emails)
      await sendEmail(to, msg.title, `${msg.body}\n\n${adminLink(msg.href)}`);
  } catch (e) {
    console.error("staff alert failed", msg.templateCode, e);
  }
}

/** A shop sent its application for review. */
export async function alertSellerApplication(db: Db, ownerUserId: string): Promise<void> {
  const r = await db.execute<{ id: string; name: string }>(sql`
    select se.id, coalesce(st.name, se.display_name, se.legal_name) as name from sellers se left join stores st on st.seller_id = se.id
    where se.owner_user_id = ${ownerUserId} and se.status = 'kyc_pending' limit 1`);
  const s = r.rows[0];
  if (!s) return;
  await alertStaff(db, {
    templateCode: "admin.seller_application",
    title: `New shop application: ${s.name}`,
    body: `${s.name} sent its application and documents for review.`,
    href: `/sellers/${s.id}`,
  });
}

/** A product (new listing or changes to a live one) is waiting for approval. */
export async function alertProductPending(
  db: Db,
  productId: string,
  kind: "new" | "edit",
): Promise<void> {
  const r = await db.execute<{ title: string; store_name: string }>(sql`
    select p.title, st.name as store_name from products p join stores st on st.id = p.store_id where p.id = ${productId}`);
  const p = r.rows[0];
  if (!p) return;
  await alertStaff(db, {
    templateCode: "admin.product_pending",
    title: kind === "new" ? `Product to approve: ${p.title}` : `Changes to approve: ${p.title}`,
    body:
      kind === "new"
        ? `${p.store_name} sent “${p.title}” for approval.`
        : `${p.store_name} changed “${p.title}”. The approved version stays live until you decide.`,
    href: `/products/${productId}`,
  });
}

/** A customer or shop opened a help request or a grievance. The support address already gets its own e-mail. */
export async function alertNewTicket(
  db: Db,
  ticket: { id: string; ticketNo: string; subject: string; kind: "help" | "grievance" },
): Promise<void> {
  await alertStaff(
    db,
    {
      templateCode: "admin.ticket",
      title: `${ticket.kind === "grievance" ? "Grievance" : "Help request"} ${ticket.ticketNo}`,
      body: ticket.subject,
      href: `/support/${ticket.id}`,
    },
    { email: false },
  );
}

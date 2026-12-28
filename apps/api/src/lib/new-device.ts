import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { isStaff } from "@toumun/auth";
import { formatDayTime } from "@toumun/utils/date";
import type { Db } from "../db";
import { deviceLabel } from "../modules/account/security";

/**
 * New-device sign-in alerts (phase3plan.md sections 3 and 13) for shop owners, shop staff and NEIKart staff: the
 * accounts that can move money or see other people's orders. Customers aren't alerted (their sessions list in
 * Account → Security shows every device instead).
 *
 * The first device an account ever uses is simply remembered. Any later sign-in from a device not seen before
 * remembers it and tells the person in the app/panel, by email, by push and (shop accounts) by SMS: device type and
 * time only, never the address or a location.
 */
export async function noteSignIn(
  db: Db,
  s: { userId: string; device: string | null; userAgent: string | null },
  now = new Date(),
): Promise<"first" | "known" | "alerted" | "skipped"> {
  if (!s.device) return "skipped";
  const who = await db.execute<{ role: string | null; seller: boolean; email: string | null; phone: string | null }>(sql`
    select u.role, exists (select 1 from seller_members m where m.user_id = u.id) as seller, u.email, u.phone_number as phone
    from users u where u.id = ${s.userId}`);
  const u = who.rows[0];
  if (!u) return "skipped";
  const staff = isStaff(u.role);
  if (!staff && !u.seller) return "skipped";

  const hash = createHash("sha256").update(s.device).digest("hex");
  const { label } = deviceLabel(s.userAgent);
  const r = await db.execute<{ inserted: boolean; others: number }>(sql`
    with prior as (select count(*)::int as n from known_devices where user_id = ${s.userId} and device_hash <> ${hash}),
    up as (
      insert into known_devices (user_id, device_hash, label) values (${s.userId}, ${hash}, ${label})
      on conflict (user_id, device_hash) do update set last_seen_at = now(), label = excluded.label
      returning (xmax = 0) as inserted
    )
    select up.inserted, prior.n as others from up, prior`);
  const row = r.rows[0];
  if (!row?.inserted) return "known";
  if (row.others === 0) return "first";

  const when = formatDayTime(now);
  const title = "New sign-in to your NEIKart account";
  const body = `Your account was just used to sign in on ${label} (${when}). If this was you, there's nothing to do. If it wasn't, change your password and sign out the other devices from ${staff ? "Security in the admin panel" : "Account → Security"} straight away.`;
  const href = staff ? "/security" : "/account/security";
  const realEmail = u.email && !/\.(invalid|local)$/.test(u.email);
  await db.execute(sql`
    insert into notifications (user_id, channel, template_code, title, body, href, status)
    select ${s.userId}, c.channel, ${staff ? "admin.security.new_device" : "security.new_device"}, ${title}, ${body}, ${href},
      case when c.channel = 'inapp' then 'sent' else 'queued' end
    from (values ('inapp'), ('email'), ('push'), ('sms')) c(channel)
    where c.channel = 'inapp'
      or (c.channel = 'email' and ${realEmail})
      or (c.channel = 'push' and (${staff} or exists (select 1 from devices d where d.user_id = ${s.userId} and d.app = 'seller')))
      or (c.channel = 'sms' and not ${staff} and ${u.phone !== null})`);
  return "alerted";
}

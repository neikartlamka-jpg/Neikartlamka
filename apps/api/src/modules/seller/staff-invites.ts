import { sql } from "drizzle-orm";
import type { Db } from "../../db";
import { audit } from "../admin/audit";

/** Invites are good for 30 days. */
export const INVITE_DAYS = 30;

/**
 * Links a signed-in person to the shop that invited their verified phone number or email (newest invite wins).
 * Runs on their first shop request after signing in, so staff "sign in normally". Returns true if they joined a shop.
 */
export async function acceptStaffInvites(db: Db, userId: string, req: { ip: string | null; requestId: string }): Promise<boolean> {
  return db.transaction(async (tx) => {
    const r = await tx.execute<{ id: string; seller_id: string; role: string }>(sql`
      select i.id, i.seller_id, i.role from seller_invites i
      join users u on u.id = ${userId}
      join sellers se on se.id = i.seller_id
      where i.accepted_at is null and i.revoked_at is null
        and i.created_at > now() - make_interval(days => ${INVITE_DAYS})
        and ((u.phone_number_verified and i.phone = u.phone_number) or (u.email_verified and i.email = lower(u.email)))
        and not exists (select 1 from seller_members m where m.user_id = ${userId})
      order by i.created_at desc limit 1
      for update of i`);
    const inv = r.rows[0];
    if (!inv) return false;
    await tx.execute(sql`
      insert into seller_members (seller_id, user_id, role) values (${inv.seller_id}, ${userId}, ${inv.role}) on conflict do nothing`);
    await tx.execute(sql`update seller_invites set accepted_at = now(), accepted_by = ${userId} where id = ${inv.id}`);
    await audit(tx, { user: { id: userId }, adminRole: `seller:${inv.role}`, ...req }, {
      action: "seller.staff.accept",
      entityType: "seller",
      entityId: inv.seller_id,
      after: { userId, role: inv.role, inviteId: inv.id },
    });
    return true;
  });
}

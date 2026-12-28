import { sql } from "drizzle-orm";
import { asSystem } from "@toumun/db";
import { ROLE_PERMISSIONS, type SellerRole, type StaffInvite, type StaffMember } from "@toumun/contracts";
import type { Context } from "../../orpc";
import { badRequest, conflict, notFound, os, requireSeller, sellerCan } from "../../orpc";
import { audit } from "../admin/audit";
import { INVITE_DAYS } from "./staff-invites";
import { requireStepUp } from "../../lib/step-up";

type MemberDb = {
  user_id: string;
  name: string | null;
  phone_number: string | null;
  email: string | null;
  email_verified: boolean;
  role: SellerRole;
  created_at: Date;
};
type InviteDb = { id: string; phone: string | null; email: string | null; role: SellerRole; created_at: Date };

const toMember = (m: MemberDb, me: string): StaffMember => ({
  userId: m.user_id,
  name: m.name?.trim() || m.phone_number || "Staff member",
  phone: m.phone_number,
  // Phone sign-ups get a placeholder address; only a confirmed email is shown.
  email: m.email_verified ? m.email : null,
  role: m.role,
  since: new Date(m.created_at).toISOString(),
  isYou: m.user_id === me,
});
const toInvite = (i: InviteDb): StaffInvite => ({
  id: i.id,
  phone: i.phone,
  email: i.email,
  role: i.role,
  createdAt: new Date(i.created_at).toISOString(),
});

const actor = (c: Pick<Context, "ip" | "requestId"> & { user: { id: string }; sellerRole: string }) => ({
  user: c.user,
  adminRole: `seller:${c.sellerRole}`,
  ip: c.ip,
  requestId: c.requestId,
});

const MEMBER_COLS = sql`m.user_id, u.name, u.phone_number, u.email, u.email_verified, m.role, m.created_at`;

const me = os.staff.me.use(requireSeller).handler(async ({ context }) => {
  const r = await context.db.execute<{ name: string }>(sql`select name from stores where id = ${context.storeId}`);
  return { role: context.sellerRole, permissions: [...ROLE_PERMISSIONS[context.sellerRole]], shopName: r.rows[0]?.name ?? "" };
});

const list = os.staff.list.use(sellerCan("staff")).handler(async ({ context }) => {
  const { db, sellerId, user } = context;
  const [members, invites] = await Promise.all([
    db.execute<MemberDb>(sql`
      select ${MEMBER_COLS} from seller_members m join users u on u.id = m.user_id
      where m.seller_id = ${sellerId} order by (m.role = 'owner') desc, m.created_at`),
    db.execute<InviteDb>(sql`
      select id, phone, email, role, created_at from seller_invites
      where seller_id = ${sellerId} and accepted_at is null and revoked_at is null
        and created_at > now() - make_interval(days => ${INVITE_DAYS})
      order by created_at desc`),
  ]);
  return { members: members.rows.map((m) => toMember(m, user.id)), invites: invites.rows.map(toInvite) };
});

const invite = os.staff.invite.use(sellerCan("staff")).handler(async ({ input, context }) => {
  const { db, sellerId } = context;
  // Adding someone who can see orders and customers' details is confirmed with a step-up code (phase3plan.md section 3).
  await requireStepUp(context.user.id, "staff", input.stepUpCode);
  const phone = input.phone ?? null;
  const email = input.email ?? null;
  return db.transaction(async (tx) => {
    // Someone who already works at a shop (this one or another) can't be invited. Other shops' staff lists are
    // hidden from a shop by row-level security, so this one yes/no lookup runs as a system step.
    const existing = await asSystem(tx, () =>
      tx.execute<{ seller_id: string }>(sql`
        select m.seller_id from users u join seller_members m on m.user_id = u.id
        where (${phone}::text is not null and u.phone_number = ${phone}) or (${email}::text is not null and lower(u.email) = ${email})
        limit 1`),
    );
    if (existing.rows[0])
      throw conflict(existing.rows[0].seller_id === sellerId ? "This person is already on your staff." : "This person already works with another shop on NEIKart.");
    const pending = await tx.execute(sql`
      select 1 from seller_invites where seller_id = ${sellerId} and accepted_at is null and revoked_at is null
        and created_at > now() - make_interval(days => ${INVITE_DAYS})
        and ((${phone}::text is not null and phone = ${phone}) or (${email}::text is not null and email = ${email}))`);
    if (pending.rows[0]) throw conflict("You've already invited this person. Cancel that invite to change the role.");
    const count = await tx.execute<{ n: number }>(sql`
      select (select count(*) from seller_members where seller_id = ${sellerId})::int
        + (select count(*) from seller_invites where seller_id = ${sellerId} and accepted_at is null and revoked_at is null
            and created_at > now() - make_interval(days => ${INVITE_DAYS}))::int as n`);
    if (count.rows[0]!.n >= 25) throw badRequest("A shop can have up to 25 staff. Remove someone first.");
    const r = await tx.execute<InviteDb>(sql`
      insert into seller_invites (seller_id, phone, email, role, invited_by)
      values (${sellerId}, ${phone}, ${email}, ${input.role}, ${context.user.id})
      returning id, phone, email, role, created_at`);
    const row = r.rows[0]!;
    await audit(tx, actor(context), {
      action: "seller.staff.invite",
      entityType: "seller",
      entityId: sellerId,
      after: { inviteId: row.id, phone, email, role: input.role },
    });
    return toInvite(row);
  });
});

const cancelInvite = os.staff.cancelInvite.use(sellerCan("staff")).handler(async ({ input, context }) => {
  const { db, sellerId } = context;
  return db.transaction(async (tx) => {
    const r = await tx.execute<InviteDb>(sql`
      update seller_invites set revoked_at = now()
      where id = ${input.id} and seller_id = ${sellerId} and accepted_at is null and revoked_at is null
      returning id, phone, email, role, created_at`);
    if (!r.rows[0]) throw notFound("Invite");
    await audit(tx, actor(context), {
      action: "seller.staff.cancel_invite",
      entityType: "seller",
      entityId: sellerId,
      before: toInvite(r.rows[0]),
    });
    return { ok: true as const };
  });
});

const setRole = os.staff.setRole.use(sellerCan("staff")).handler(async ({ input, context }) => {
  const { db, sellerId, user } = context;
  if (input.userId === user.id) throw badRequest("You can't change your own role.");
  return db.transaction(async (tx) => {
    const cur = await tx.execute<{ role: SellerRole }>(sql`
      select role from seller_members where seller_id = ${sellerId} and user_id = ${input.userId} for update`);
    const before = cur.rows[0];
    if (!before) throw notFound("Staff member");
    if (before.role === "owner") throw badRequest("The owner's role can't be changed.");
    await tx.execute(sql`update seller_members set role = ${input.role} where seller_id = ${sellerId} and user_id = ${input.userId}`);
    await audit(tx, actor(context), {
      action: "seller.staff.set_role",
      entityType: "seller",
      entityId: sellerId,
      before: { userId: input.userId, role: before.role },
      after: { userId: input.userId, role: input.role },
    });
    const r = await tx.execute<MemberDb>(sql`
      select ${MEMBER_COLS} from seller_members m join users u on u.id = m.user_id
      where m.seller_id = ${sellerId} and m.user_id = ${input.userId}`);
    return toMember(r.rows[0]!, user.id);
  });
});

const remove = os.staff.remove.use(sellerCan("staff")).handler(async ({ input, context }) => {
  const { db, sellerId, user } = context;
  if (input.userId === user.id) throw badRequest("You can't remove yourself.");
  return db.transaction(async (tx) => {
    const r = await tx.execute<{ role: SellerRole }>(sql`
      delete from seller_members where seller_id = ${sellerId} and user_id = ${input.userId} and role <> 'owner' returning role`);
    if (!r.rows[0]) throw notFound("Staff member");
    // Access ends at once: every shop call re-reads seller_members. Their app sessions on this account stay valid for
    // the rest of their account (they may also be a customer), so sessions are left alone.
    await audit(tx, actor(context), {
      action: "seller.staff.remove",
      entityType: "seller",
      entityId: sellerId,
      before: { userId: input.userId, role: r.rows[0].role },
    });
    return { ok: true as const };
  });
});

export const staffRouter = { me, list, invite, cancelInvite, setRole, remove };

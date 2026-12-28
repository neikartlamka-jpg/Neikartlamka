import { sql } from "drizzle-orm";
import { acceptVersionString } from "../../lib/legal-versions";
import { rolesOf } from "@toumun/auth";
import { parsePointEwkb } from "@toumun/db";
import { badRequest, notFound, os, requireUser } from "../../orpc";
import type { Db } from "../../db";
import { accountExtrasRouter } from "./extras";
import { customerReviewsRouter } from "./reviews";

/** Phone sign-ups get a placeholder address Better Auth requires; never show it. */
const realEmail = (email: string | null | undefined) => (email && !email.endsWith(".invalid") && !email.includes("@phone.") ? email : null);

type MeUser = { id: string; name: string; email: string; phoneNumber?: string | null; role?: string | null; createdAt: Date | string };

/** The terms and privacy notice are accepted together as one consent (phase1plan.md 9.9). */
/** Versions published with "ask everyone to accept again" (lib/legal-versions.ts); small fixes don't ask again. */
export async function currentTermsVersion(db: Db): Promise<string> {
  return acceptVersionString(db, "terms");
}

async function toMe(db: Db, u: MeUser) {
  const [version, given, marketing] = await Promise.all([
    currentTermsVersion(db),
    db.execute<{ notice_version: string }>(sql`select notice_version from consents where user_id = ${u.id} and purpose = 'terms_privacy' and withdrawn_at is null order by given_at desc limit 1`),
    db.execute<{ id: string }>(sql`select id from consents where user_id = ${u.id} and purpose = 'marketing' and withdrawn_at is null limit 1`),
  ]);
  return {
    id: u.id,
    name: u.name,
    phone: u.phoneNumber ?? null,
    email: realEmail(u.email),
    roles: rolesOf(u.role),
    createdAt: new Date(u.createdAt).toISOString(),
    consentRequired: given.rows[0]?.notice_version !== version,
    marketingOptIn: marketing.rows.length > 0,
  };
}

type AddressRow = {
  id: string; label: string; name: string; phone: string; line1: string; line2: string | null; landmark: string | null;
  locality: string; city: string; pincode: string; location: string; is_default: boolean; serviceable: boolean | null;
}
const toAddress = (r: AddressRow) => ({
  id: r.id, label: r.label, name: r.name, phone: r.phone, line1: r.line1, line2: r.line2, landmark: r.landmark,
  locality: r.locality, city: r.city, pincode: r.pincode, point: parsePointEwkb(r.location), isDefault: r.is_default, serviceable: Boolean(r.serviceable),
});

export async function listAddresses(db: Db, userId: string) {
  const r = await db.execute<AddressRow>(sql`
    select a.id, a.label, a.name, a.phone, a.line1, a.line2, a.landmark, a.locality, a.city, a.pincode, a.location, a.is_default,
      p.is_serviceable as serviceable
    from addresses a left join pincodes p on p.pincode = a.pincode
    where a.user_id = ${userId} and a.deleted_at is null
    order by a.is_default desc, a.updated_at desc`);
  return r.rows.map(toAddress);
}

/** Read from the database, not the session cookie cache, so a name change shows at once. */
const me = os.account.me.handler(async ({ context }) => {
  if (!context.session) return null;
  const r = await context.db.execute<{ id: string; name: string; email: string; phone_number: string | null; role: string; created_at: Date }>(sql`
    select id, name, email, phone_number, role, created_at from users where id = ${context.session.user.id} and not banned`);
  const u = r.rows[0];
  return u ? toMe(context.db, { id: u.id, name: u.name, email: u.email, phoneNumber: u.phone_number, role: u.role, createdAt: u.created_at }) : null;
});

const updateName = os.account.updateName.use(requireUser).handler(async ({ input, context }) => {
  const r = await context.db.execute<{ id: string; name: string; email: string; phone_number: string | null; role: string; created_at: Date }>(sql`
    update users set name = ${input.name}, updated_at = now() where id = ${context.user.id}
    returning id, name, email, phone_number, role, created_at`);
  const u = r.rows[0]!;
  return toMe(context.db, { id: u.id, name: u.name, email: u.email, phoneNumber: u.phone_number, role: u.role, createdAt: u.created_at });
});

const acceptConsent = os.account.acceptConsent.use(requireUser).handler(async ({ input, context }) => {
  const { db, user, ip } = context;
  const version = await currentTermsVersion(db);
  await db.execute(sql`
    insert into consents (user_id, purpose, notice_version, channel, ip_address)
    values (${user.id}, 'terms_privacy', ${version}, ${input.channel}, ${ip})`);
  const r = await db.execute<{ id: string; name: string; email: string; phone_number: string | null; role: string; created_at: Date }>(sql`
    select id, name, email, phone_number, role, created_at from users where id = ${user.id}`);
  const u = r.rows[0]!;
  return toMe(db, { id: u.id, name: u.name, email: u.email, phoneNumber: u.phone_number, role: u.role, createdAt: u.created_at });
});

const setMarketing = os.account.setMarketing.use(requireUser).handler(async ({ input, context }) => {
  const { db, user, ip } = context;
  if (input.optIn) {
    await db.execute(sql`
      insert into consents (user_id, purpose, notice_version, channel, ip_address)
      values (${user.id}, 'marketing', '1', 'web', ${ip})`);
  } else {
    await db.execute(sql`update consents set withdrawn_at = now() where user_id = ${user.id} and purpose = 'marketing' and withdrawn_at is null`);
  }
  const r = await db.execute<{ id: string; name: string; email: string; phone_number: string | null; role: string; created_at: Date }>(sql`
    select id, name, email, phone_number, role, created_at from users where id = ${user.id}`);
  const u = r.rows[0]!;
  return toMe(db, { id: u.id, name: u.name, email: u.email, phoneNumber: u.phone_number, role: u.role, createdAt: u.created_at });
});

const addresses = os.account.addresses.use(requireUser).handler(({ context }) => listAddresses(context.db, context.user.id));

const addAddress = os.account.addAddress.use(requireUser).handler(async ({ input, context }) => {
  const { db, user } = context;
  const count = await db.execute<{ n: number }>(sql`select count(*)::int as n from addresses where user_id = ${user.id} and deleted_at is null`);
  if ((count.rows[0]?.n ?? 0) >= 10) throw badRequest("You can save up to 10 addresses. Remove one first.");
  const id = await db.transaction(async (tx) => {
    const loc = await tx.execute<{ id: string }>(sql`select id from localities where id = ${input.localityId}`);
    if (!loc.rows[0]) throw notFound("Locality");
    const isFirst = (count.rows[0]?.n ?? 0) === 0;
    const makeDefault = input.makeDefault || isFirst;
    if (makeDefault) await tx.execute(sql`update addresses set is_default = false where user_id = ${user.id}`);
    const r = await tx.execute<{ id: string }>(sql`
      insert into addresses (user_id, label, name, phone, line1, line2, landmark, locality, city, district, state_code, pincode, location, is_default)
      select ${user.id}, ${input.label}, ${input.name}, ${input.phone}, ${input.line1}, ${input.line2 || null}, ${input.landmark || null},
        l.name, 'Churachandpur', 'Churachandpur', 'MN', l.pincode, l.point, ${makeDefault}
      from localities l where l.id = ${input.localityId}
      returning id`);
    return r.rows[0]!.id;
  });
  const all = await listAddresses(db, user.id);
  return all.find((a) => a.id === id)!;
});

const removeAddress = os.account.removeAddress.use(requireUser).handler(async ({ input, context }) => {
  const { db, user } = context;
  await db.transaction(async (tx) => {
    const r = await tx.execute<{ is_default: boolean }>(sql`
      select is_default from addresses where id = ${input.id} and user_id = ${user.id} and deleted_at is null for update`);
    if (r.rows[0]) await tx.execute(sql`update addresses set deleted_at = now(), is_default = false, updated_at = now() where id = ${input.id}`);
    if (!r.rows[0]) throw notFound("Address");
    if (r.rows[0].is_default) {
      await tx.execute(sql`
        update addresses set is_default = true where id = (
          select id from addresses where user_id = ${user.id} and deleted_at is null order by updated_at desc limit 1)`);
    }
  });
  return { ok: true as const };
});

export const accountRouter = { me, updateName, addresses, addAddress, removeAddress, acceptConsent, setMarketing, ...accountExtrasRouter, ...customerReviewsRouter };

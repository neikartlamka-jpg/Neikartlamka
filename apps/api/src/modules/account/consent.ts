import { sql } from "drizzle-orm";
import { acceptVersionString } from "../../lib/legal-versions";
import type { Db } from "../../db";

/** Same as router.ts currentTermsVersion; kept here so auth.ts can import this file without the router. */
async function currentTermsVersion(db: Db): Promise<string> {
  return acceptVersionString(db, "terms");
}

/**
 * Consent given on the sign-up step (phase1plan.md 9.9), written once the new account exists: phone OTP
 * (modules/account/phone-auth.ts), Google and Apple (packages/auth/src/server.ts → onSocialSignUp) and email
 * sign-up (email-auth.ts). Only for an account created in the last few minutes that has no consent yet, so a
 * replayed request can't stack rows or back-date anything.
 */
export async function recordSignUpConsent(
  db: Db,
  userId: string,
  opts: { channel: "web" | "app"; ip: string | null; marketing?: boolean },
): Promise<boolean> {
  const version = await currentTermsVersion(db);
  const r = await db.execute<{ id: string }>(sql`
    insert into consents (user_id, purpose, notice_version, channel, ip_address)
    select ${userId}::uuid, 'terms_privacy', ${version}, ${opts.channel}, ${opts.ip}
    where exists (select 1 from users where id = ${userId}::uuid and created_at > now() - interval '15 minutes')
      and not exists (select 1 from consents where user_id = ${userId}::uuid and purpose = 'terms_privacy' and withdrawn_at is null)
    returning id`);
  if (!r.rows[0]) return false;
  // Marketing is a separate, optional choice (never bundled with the terms).
  if (opts.marketing)
    await db.execute(sql`
      insert into consents (user_id, purpose, notice_version, channel, ip_address)
      values (${userId}::uuid, 'marketing', '1', ${opts.channel}, ${opts.ip})`);
  return true;
}

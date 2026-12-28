import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import { devOtpOutbox } from "@toumun/auth/server";
import type { MyConsent, SignedInDevice, SignInMethods } from "@toumun/contracts";
import { appleEnabled, auth, googleEnabled } from "../../auth";
import type { Db } from "../../db";
import { isProd } from "../../env";
import { otpCodeUsed, takeOtpSend, waitMessage } from "../../lib/otp-guard";
import { consumeStepUp, requireStepUp, startStepUp } from "../../lib/step-up";
import { badRequest, conflict, notFound, os, requireUser } from "../../orpc";

/**
 * Account security and privacy for every signed-in person (customers, shop owners and staff, riders):
 * sign-in methods, password, phone change, signed-in devices, consents and "download my data".
 * Sensitive changes need a step-up code (lib/step-up.ts).
 */

const iso = (d: Date | string) => new Date(d).toISOString();
const realEmail = (email: string | null | undefined) =>
  email && !email.endsWith(".invalid") && !email.includes("@phone.") ? email : null;

/** Better Auth answers with an APIError whose body carries a code; turn the common ones into plain sentences. */
function authError(e: unknown, fallback: string): ORPCError<string, unknown> {
  const body = (e as { body?: { code?: string; message?: string } })?.body;
  const code = body?.code ?? "";
  if (code === "INVALID_PASSWORD") return badRequest("Your current password isn't right.");
  if (code === "PASSWORD_TOO_SHORT")
    return badRequest("Use at least 8 characters for your password.");
  if (code === "PASSWORD_TOO_LONG") return badRequest("That password is too long.");
  if (code === "INVALID_OTP")
    return badRequest("That code isn't right. Check the SMS and try again.");
  if (code === "OTP_EXPIRED" || code === "OTP_NOT_FOUND")
    return badRequest("That code has expired. Send a new one.");
  if (code === "TOO_MANY_ATTEMPTS") return badRequest("Too many wrong codes. Send a new one.");
  if (code === "PHONE_NUMBER_EXIST")
    return conflict("This number is already on another NEIKart account.");
  return badRequest(fallback);
}

// Sign-in methods ------------------------------------------------------------------

async function loadMethods(db: Db, userId: string): Promise<SignInMethods> {
  const r = await db.execute<{
    phone_number: string | null;
    email: string;
    email_verified: boolean;
    providers: string[] | null;
    has_password: boolean;
    passkeys: number;
  }>(sql`
    select u.phone_number, u.email, u.email_verified,
      (select array_agg(provider_id) from auth_accounts where user_id = u.id) as providers,
      exists (select 1 from auth_accounts where user_id = u.id and provider_id = 'credential' and password is not null) as has_password,
      (select count(*)::int from passkeys where user_id = u.id) as passkeys
    from users u where u.id = ${userId}`);
  const u = r.rows[0];
  if (!u) throw notFound("Account");
  const providers = new Set(u.providers ?? []);
  const email = realEmail(u.email);
  return {
    phone: u.phone_number,
    email,
    emailVerified: Boolean(email && u.email_verified),
    hasPassword: u.has_password,
    canSetPassword: u.has_password || Boolean(email && u.email_verified),
    google: { linked: providers.has("google"), available: googleEnabled },
    apple: { linked: providers.has("apple"), available: appleEnabled },
    passkeys: Number(u.passkeys),
  };
}

const stepUpStart = os.account.stepUpStart
  .use(requireUser)
  .handler(({ input, context }) =>
    startStepUp(context.db, context.user.id, input.purpose, context.ip),
  );

const signInMethods = os.account.signInMethods
  .use(requireUser)
  .handler(({ context }) => loadMethods(context.db, context.user.id));

const changePassword = os.account.changePassword
  .use(requireUser)
  .handler(async ({ input, context }) => {
    const { db, user, headers } = context;
    const methods = await loadMethods(db, user.id);
    if (methods.hasPassword) {
      if (!input.currentPassword) throw badRequest("Enter your current password.");
      try {
        await auth.api.changePassword({
          body: {
            currentPassword: input.currentPassword,
            newPassword: input.newPassword,
            revokeOtherSessions: input.signOutOthers,
          },
          headers,
        });
      } catch (e) {
        throw authError(e, "Couldn't change your password. Please try again.");
      }
      return { ok: true as const };
    }
    if (!methods.canSetPassword)
      throw badRequest(
        "Add and confirm an email first: you'll sign in with that email and this password.",
      );
    await requireStepUp(user.id, "password", input.stepUpCode);
    try {
      await auth.api.setPassword({ body: { newPassword: input.newPassword }, headers });
    } catch (e) {
      throw authError(e, "Couldn't set your password. Please try again.");
    }
    if (input.signOutOthers) await signOutOthers(db, user.id, context.session!.session.id);
    return { ok: true as const };
  });

const unlinkMethod = os.account.unlinkMethod
  .use(requireUser)
  .handler(async ({ input, context }) => {
    const { db, user } = context;
    const m = await loadMethods(db, user.id);
    const linked = input.provider === "google" ? m.google.linked : m.apple.linked;
    if (!linked) return m;
    const otherSocial = input.provider === "google" ? m.apple.linked : m.google.linked;
    if (!m.phone && !m.hasPassword && !otherSocial)
      throw badRequest(
        "This is your only way to sign in. Add a mobile number or a password first.",
      );
    await db.execute(
      sql`delete from auth_accounts where user_id = ${user.id} and provider_id = ${input.provider}`,
    );
    return loadMethods(db, user.id);
  });

const phoneChangeStart = os.account.phoneChangeStart
  .use(requireUser)
  .handler(async ({ input, context }) => {
    const { db, user, ip } = context;
    const cur = await db.execute<{ phone_number: string | null }>(
      sql`select phone_number from users where id = ${user.id}`,
    );
    if (cur.rows[0]?.phone_number === input.newPhone)
      throw badRequest("That's already your number.");
    await requireStepUp(user.id, "phone", input.stepUpCode, { consume: false });
    const taken = await db.execute(
      sql`select 1 from users where phone_number = ${input.newPhone} and id <> ${user.id}`,
    );
    if (taken.rows.length) throw conflict("This number is already on another NEIKart account.");
    const wait = await takeOtpSend({ phone: input.newPhone, ip });
    if (wait > 0) throw new ORPCError("TOO_MANY_REQUESTS", { message: waitMessage(wait) });
    try {
      await auth.api.sendPhoneNumberOTP({ body: { phoneNumber: input.newPhone } });
    } catch (e) {
      throw authError(e, "We couldn't send the code right now. Please try again in a minute.");
    }
    return { devCode: isProd ? null : (devOtpOutbox.get(input.newPhone)?.code ?? null) };
  });

const phoneChangeConfirm = os.account.phoneChangeConfirm
  .use(requireUser)
  .handler(async ({ input, context }) => {
    const { db, user, headers } = context;
    await requireStepUp(user.id, "phone", input.stepUpCode, { consume: false });
    try {
      await auth.api.verifyPhoneNumber({
        body: { phoneNumber: input.newPhone, code: input.code, updatePhoneNumber: true },
        headers,
      });
    } catch (e) {
      throw authError(e, "Couldn't change your number. Please try again.");
    }
    await otpCodeUsed(input.newPhone);
    await consumeStepUp(user.id, "phone");
    return loadMethods(db, user.id);
  });

// Signed-in devices -----------------------------------------------------------------

/** "Chrome on Android", "NEIKart app on iPhone". Never the raw user-agent string. */
export function deviceLabel(ua: string | null): { label: string; kind: "web" | "app" } {
  const s = ua ?? "";
  const os =
    /iPhone|iOS|CFNetwork|Darwin/i.test(s) && !/Macintosh/i.test(s)
      ? "iPhone"
      : /iPad/i.test(s)
        ? "iPad"
        : /Android|okhttp/i.test(s)
          ? "Android"
          : /Windows/i.test(s)
            ? "Windows"
            : /Macintosh|Mac OS/i.test(s)
              ? "Mac"
              : /Linux/i.test(s)
                ? "Linux"
                : null;
  const app = /okhttp|CFNetwork|Expo|NEIKart|toumun/i.test(s) && !/Mozilla/i.test(s);
  if (app) return { label: `NEIKart app${os ? ` on ${os}` : ""}`, kind: "app" };
  const browser = /Edg\//.test(s)
    ? "Edge"
    : /SamsungBrowser/.test(s)
      ? "Samsung Internet"
      : /Firefox\//.test(s)
        ? "Firefox"
        : /Chrome\//.test(s)
          ? "Chrome"
          : /Safari\//.test(s)
            ? "Safari"
            : s
              ? "A browser"
              : "Unknown device";
  return { label: os ? `${browser} on ${os}` : browser, kind: "web" };
}

async function signOutOthers(db: Db, userId: string, currentId: string): Promise<number> {
  const r = await db.execute(
    sql`delete from sessions where user_id = ${userId} and id <> ${currentId} returning id`,
  );
  return r.rows.length;
}

const devices = os.account.devices
  .use(requireUser)
  .handler(async ({ context }): Promise<SignedInDevice[]> => {
    const current = context.session!.session.id;
    const r = await context.db.execute<{
      id: string;
      user_agent: string | null;
      created_at: Date;
      updated_at: Date;
      expires_at: Date;
    }>(sql`
    select id, user_agent, created_at, updated_at, expires_at from sessions
    where user_id = ${context.user.id} and expires_at > now() order by (id = ${current}) desc, updated_at desc limit 50`);
    return r.rows.map((x) => ({
      id: x.id,
      ...deviceLabel(x.user_agent),
      current: x.id === current,
      signedInAt: iso(x.created_at),
      lastActiveAt: iso(x.updated_at),
      expiresAt: iso(x.expires_at),
    }));
  });

const signOutDevice = os.account.signOutDevice
  .use(requireUser)
  .handler(async ({ input, context }) => {
    if (input.id === context.session!.session.id)
      throw badRequest("That's this device. Use Sign out instead.");
    const r = await context.db.execute(
      sql`delete from sessions where id = ${input.id} and user_id = ${context.user.id} returning id`,
    );
    if (!r.rows.length) throw notFound("Device");
    return { ok: true as const };
  });

const signOutOtherDevices = os.account.signOutOtherDevices
  .use(requireUser)
  .handler(async ({ context }) => ({
    signedOut: await signOutOthers(context.db, context.user.id, context.session!.session.id),
  }));

// Consents and data export ------------------------------------------------------------

const CONSENT_LABELS: Record<string, string> = {
  terms_privacy: "Terms of Use and Privacy Notice",
  marketing: "Offers and updates by SMS and email",
  seller_terms: "Seller terms",
  rider_terms: "Rider terms",
  order_updates_email_optout: "No order emails",
  order_updates_whatsapp: "Order updates on WhatsApp",
};
const WITHDRAWABLE = new Set(["marketing", "order_updates_whatsapp"]);

async function listConsents(db: Db, userId: string): Promise<MyConsent[]> {
  const r = await db.execute<{
    id: string;
    purpose: string;
    notice_version: string;
    channel: string;
    given_at: Date;
    withdrawn_at: Date | null;
  }>(sql`
    select id, purpose, notice_version, channel, given_at, withdrawn_at from consents
    where user_id = ${userId} and purpose <> 'order_updates_email_optout' order by given_at desc limit 200`);
  return r.rows.map((x) => ({
    id: x.id,
    purpose: x.purpose,
    label: CONSENT_LABELS[x.purpose] ?? x.purpose.replace(/_/g, " "),
    noticeVersion: x.notice_version,
    channel: x.channel,
    givenAt: iso(x.given_at),
    withdrawnAt: x.withdrawn_at ? iso(x.withdrawn_at) : null,
    canWithdraw: !x.withdrawn_at && WITHDRAWABLE.has(x.purpose),
  }));
}

const consents = os.account.consents
  .use(requireUser)
  .handler(({ context }) => listConsents(context.db, context.user.id));

const withdrawConsent = os.account.withdrawConsent
  .use(requireUser)
  .handler(async ({ input, context }) => {
    const { db, user } = context;
    const r = await db.execute<{ purpose: string; withdrawn_at: Date | null }>(
      sql`select purpose, withdrawn_at from consents where id = ${input.id} and user_id = ${user.id}`,
    );
    const row = r.rows[0];
    if (!row) throw notFound("Consent");
    if (!WITHDRAWABLE.has(row.purpose))
      throw badRequest(
        "The terms can't be withdrawn on their own, because the account can't work without them. To stop using NEIKart, ask us to delete your account.",
      );
    if (!row.withdrawn_at)
      await db.execute(sql`update consents set withdrawn_at = now() where id = ${input.id}`);
    return listConsents(db, user.id);
  });

/** Tables holding the person's own rows, with columns that are secrets or internal to leave out. */
export const EXPORT_TABLES: [key: string, table: string, drop: string[]][] = [
  ["addresses", "addresses", ["user_id", "location"]],
  ["consents", "consents", ["user_id"]],
  ["wishlist", "wishlists", ["user_id"]],
  ["cart", "carts", ["user_id"]],
  ["recentlyViewed", "recently_viewed", ["user_id"]],
  ["searches", "search_history", ["user_id"]],
  ["stockAlerts", "stock_alerts", ["user_id"]],
  ["reviews", "reviews", ["user_id"]],
  ["returns", "returns", ["user_id"]],
  ["couponsUsed", "coupon_redemptions", ["user_id"]],
  ["supportTickets", "support_tickets", ["user_id"]],
  ["notifications", "notifications", ["user_id"]],
  ["appInstalls", "devices", ["user_id", "push_token"]],
  ["signedInDevices", "sessions", ["user_id", "token", "impersonated_by"]],
  ["shopMemberships", "seller_members", ["user_id"]],
  ["riderShifts", "rider_shifts", ["user_id"]],
];

const exportData = os.account.exportData.use(requireUser).handler(async ({ context }) => {
  const { db, user } = context;
  const p = await db.execute<Record<string, unknown>>(sql`
    select id, name, email, email_verified, phone_number, locale, role, created_at from users where id = ${user.id}`);
  const profile = p.rows[0] ?? {};
  if (typeof profile.email === "string" && !realEmail(profile.email)) profile.email = null;
  const out: Record<string, unknown> = {
    about:
      "Everything NEIKart holds about your account, as of the time below. Amounts are in paise (₹1 = 100 paise).",
    generatedAt: new Date().toISOString(),
    profile,
    signInMethods: await loadMethods(db, user.id),
  };
  const orders = await db.execute<Record<string, unknown>>(sql`
    select o.order_no, o.placed_at, o.payment_method, o.payment_status, o.total_paise, o.delivery_fee_paise, o.discount_paise, o.coupon_code, o.address,
      coalesce((select jsonb_agg(jsonb_build_object('subOrderNo', so.sub_order_no, 'status', so.status, 'shop', st.name,
        'items', (select jsonb_agg(jsonb_build_object('title', oi.title_snapshot, 'variant', oi.variant_label, 'qty', oi.qty,
          'unitPricePaise', oi.unit_price_paise, 'lineTotalPaise', oi.line_total_paise)) from order_items oi where oi.seller_order_id = so.id)))
        from seller_orders so join stores st on st.id = so.store_id where so.order_id = o.id), '[]'::jsonb) as shops
    from orders o where o.user_id = ${user.id} order by o.placed_at desc nulls last limit 2000`);
  out.orders = orders.rows;
  for (const [key, table, drop] of EXPORT_TABLES) {
    const dropList = `{${drop.join(",")}}`;
    const rows = await db
      .execute<{ row: unknown }>(
        sql`select to_jsonb(t) - ${dropList}::text[] as row from ${sql.identifier(table)} t where t.user_id = ${user.id} limit 2000`,
      )
      .catch(() => ({ rows: [] as { row: unknown }[] }));
    out[key] = rows.rows.map((r) => r.row);
  }
  return {
    fileName: `neikart-my-data-${new Date().toISOString().slice(0, 10)}.json`,
    json: JSON.stringify(out, null, 2),
  };
});

export const accountSecurityRouter = {
  stepUpStart,
  signInMethods,
  changePassword,
  unlinkMethod,
  phoneChangeStart,
  phoneChangeConfirm,
  devices,
  signOutDevice,
  signOutOtherDevices,
  consents,
  withdrawConsent,
  exportData,
};

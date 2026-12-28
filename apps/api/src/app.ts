import { randomUUID } from "node:crypto";
import { ORPCError, onError } from "@orpc/server";
import { RPCHandler } from "@orpc/server/fetch";
import { devOtpOutbox } from "@toumun/auth/server";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { appleEnabled, auth, googleEnabled } from "./auth";
import { db } from "./db";
import { allowedOrigins, env, isProd, nativePasskeys } from "./env";
import { serveMedia } from "./lib/media";
import { reportError } from "./lib/sentry";
import { uploadKycDocument } from "./lib/kyc-upload";
import { uploadImage } from "./lib/upload";
import { serveKycFile } from "./modules/admin/kyc-file";
import { serveExportFile } from "./modules/admin/export-file";
import { serveProofPhoto } from "./modules/admin/proof-file";
import { adminPasswordSignIn } from "./modules/admin/password-sign-in";
import { adminMfaConfirm, adminMfaSetup, adminMfaVerify, adminReconfirm } from "./modules/admin/mfa";
import { adminMfaPasskeyOptions, adminMfaPasskeyVerify } from "./modules/admin/staff-passkeys";
import { acceptStaffInviteRoute, staffInvitePreviewRoute } from "./modules/admin/staff";
import { EMAIL_AUTH_PATHS, emailAuthRoute } from "./modules/account/email-auth";
import { PHONE_AUTH_PATHS, phoneAuthRoute } from "./modules/account/phone-auth";
import { turnstileEnabled } from "./lib/otp-guard";
import { emailLinkLanding } from "./modules/account/email-links";
import { mobileExchange, mobileGoogleDone, mobileGoogleStart } from "./modules/account/mobile-auth";
import { cashfreeWebhook } from "./modules/payments/webhook";
import {
  msg91Webhook,
  whatsappVerify,
  whatsappWebhook,
} from "./modules/messaging/delivery-webhooks";
import { customerOrderEvents, guestTrackEvents } from "./modules/orders/events";
import { uploadDeliveryProof } from "./modules/rider/proof-upload";
import { serveReturnPhoto, uploadReturnPhoto } from "./modules/orders/return-photos";
import { uploadDisputePhoto } from "./modules/seller/dispute-photos";
import { serveReviewPhoto, uploadReviewPhoto } from "./modules/account/review-photos";
import { router } from "./router";
import { applyProductChanges } from "./modules/seller/product-edit";
import { invoicePdfRoute, statementPdfRoute } from "./modules/seller/documents";
import { reportPdfRoute } from "./modules/seller/report-pdf";
import { authHeaders, requestIp } from "./lib/client-ip";
import { adAppEvent, adClick, adView } from "./lib/ad-events";
import { deviceCookie } from "./lib/device-id";
import { isPermissionDenied, noteSignal } from "./lib/security-alerts";
import { jsonBodyLimit, sameSiteWrites, uploadBodyLimit, webhookBodyLimit } from "./lib/request-guards";

const rpc = new RPCHandler(router, {
  // Unexpected failures inside procedures (not the 4xx answers they give on purpose) go to Sentry.
  clientInterceptors: [
    onError((error, { path }) => {
      if (isPermissionDenied(error)) noteSignal(db, "rls_denied");
      if (error instanceof ORPCError && error.status < 500) return;
      reportError(error, { tags: { kind: "rpc", procedure: path.join(".") } });
    }),
  ],
});

export const app = new Hono();

app.use("*", secureHeaders({ crossOriginResourcePolicy: false }));
const corsFor = cors({
  origin: (origin) => (allowedOrigins.includes(origin) ? origin : null),
  credentials: true,
  maxAge: 600,
});
app.use("/rpc/*", corsFor);
app.use("/api/auth/*", corsFor);
// Writes only from our own websites (or the apps, which send no Origin), and request size limits (lib/request-guards.ts).
for (const path of ["/rpc/*", "/api/auth/*", "/admin/*", "/auth/*", "/upload/*", "/orders/*", "/returns/*", "/reviews/*", "/pdf/*"])
  app.use(path, sameSiteWrites);
for (const path of ["/rpc/*", "/api/auth/*", "/admin/*", "/auth/*", "/orders/*", "/returns/*", "/reviews/*", "/pdf/*", "/ads/*"])
  app.use(path, jsonBodyLimit);
app.use("/upload/*", uploadBodyLimit);
app.use("/webhooks/*", webhookBodyLimit);
// Which device a sign-in comes from (new-device alerts, lib/device-id.ts).
app.use("/api/auth/*", deviceCookie);
app.use("/admin/auth/*", deviceCookie);
app.use("/auth/mobile/*", deviceCookie);
app.use("/upload/*", corsFor);
app.use("/admin/*", corsFor);

app.get("/up", (c) => c.json({ ok: true }));
app.get("/media/*", serveMedia);
// Paid placements: view pixel and click redirect (lib/ad-events.ts). No cookies, no personal data.
app.get("/ads/:id/v.gif", adView);
app.get("/ads/:id/c", adClick);
// The customer app's view and click (no pixel or redirect there): POST, plain-text install token, always 204.
app.post("/ads/:id/v", adAppEvent);
app.post("/ads/:id/c", adAppEvent);

// Email + password for customers and shop owners: consent on sign-up, staff accounts refused (modules/account/email-auth.ts).
// Staff sign in through /admin/auth/sign-in (admin role check and lockout).
for (const path of EMAIL_AUTH_PATHS) app.post(`/api/auth${path}`, emailAuthRoute);
// Phone OTP: Turnstile and per-phone/address/device limits before a send; consent before a new account (modules/account/phone-auth.ts).
for (const path of PHONE_AUTH_PATHS) app.post(`/api/auth${path}`, phoneAuthRoute);
app.post("/admin/auth/sign-in", adminPasswordSignIn);
// The admin second step: authenticator code or backup code, and first-time set-up (modules/admin/mfa.ts).
app.post("/admin/auth/mfa/verify", adminMfaVerify);
// "Confirm it's you" before inviting staff, bulk exports and payout decisions (fresh authenticator code).
app.post("/admin/auth/reconfirm", adminReconfirm);
app.post("/admin/auth/mfa/setup", adminMfaSetup);
app.post("/admin/auth/mfa/confirm", adminMfaConfirm);
// …or a passkey the staff member added on the Security page, after the password only (modules/admin/staff-passkeys.ts).
app.post("/admin/auth/mfa/passkey/options", adminMfaPasskeyOptions);
app.post("/admin/auth/mfa/passkey/verify", adminMfaPasskeyVerify);
// Staff invitation acceptance: sets the password for the invited email (modules/admin/staff.ts).
app.get("/admin/auth/invite", staffInvitePreviewRoute);
app.post("/admin/auth/invite/accept", acceptStaffInviteRoute);
// Better Auth's own two-factor routes are not public: only staff turn it on, through the routes above.
app.all("/api/auth/two-factor/*", (c) => c.json({ message: "Not found." }, 404));
// Better Auth's admin routes (set-role, create-user, impersonate, list-users, ...) are not public either:
// they skip requireStaff, the second step and the audit log. Staff are managed only through the admin.* procedures.
// The admin plugin stays loaded so banned users are still refused at sign-in.
app.all("/api/auth/admin/*", (c) => c.json({ message: "Not found." }, 404));

// Better Auth: phone OTP, Google, sessions.
app.on(["GET", "POST"], "/api/auth/*", (c) => {
  const raw = c.req.raw;
  const init: RequestInit & { duplex?: "half" } = { method: raw.method, headers: authHeaders(c) };
  if (raw.method !== "GET") Object.assign(init, { body: raw.body, duplex: "half" });
  return auth.handler(new Request(raw.url, init));
});

// "Continue with Google" for the phone apps (PKCE-style one-time code; modules/account/mobile-auth.ts).
app.get("/auth/mobile/google", mobileGoogleStart);
app.get("/auth/mobile/done", mobileGoogleDone);
app.post("/auth/mobile/exchange", mobileExchange);
// Confirm-email and reset-password links from the phone apps: "Open in the app" or the website.
app.get("/auth/mobile/open", emailLinkLanding);

/** Which sign-in methods the websites should offer. */
app.get("/auth/options", (c) =>
  c.json({
    google: googleEnabled,
    apple: appleEnabled,
    phone: true,
    email: true,
    // Public by design (the widget needs it); blank → the websites skip Turnstile.
    turnstileSiteKey: turnstileEnabled ? env.TURNSTILE_SITE_KEY : null,
    // Phone apps: passkeys only where the API accepts that platform's origin for this relying party.
    passkey: nativePasskeys,
  }),
);

// Seller product photos (session cookie, CORS-limited to our sites).
app.post("/upload/image", uploadImage);
// Seller papers for review. Stored privately, never served back.
app.post("/upload/kyc", uploadKycDocument);
// The admin panel's KYC viewer: admins only, every view is logged (modules/admin/kyc-file.ts).
app.get("/admin/kyc/:id", serveKycFile);
// Finished admin exports: same staff member, signed 15-minute link, audited (modules/admin/export-file.ts).
app.get("/admin/exports/:id/file", serveExportFile);
// Rider proof-of-delivery photos for staff: orders.view, every view logged (modules/admin/proof-file.ts).
app.get("/admin/proof/:id", serveProofPhoto);

// Live order tracking (Server-Sent Events): the owner's order page, and the guest tracking link (status only).
app.use("/orders/*", corsFor);
app.use("/track/*", corsFor);
app.get("/orders/:id/events", customerOrderEvents);
app.get("/track/:token/events", guestTrackEvents);
// Rider proof-of-delivery photo (private storage; idempotent so an offline replay never stores it twice).
app.post("/upload/proof", uploadDeliveryProof);
// Return photos: private storage; read back only by the customer, that shop's order staff and admins.
app.post("/upload/return-photo", uploadReturnPhoto);
// A shop's evidence photo on its dispute (same private storage and reader as return photos; modules/seller/dispute-photos.ts).
app.post("/upload/dispute-photo", uploadDisputePhoto);
app.use("/returns/*", corsFor);
app.get("/returns/photo/:id", serveReturnPhoto);
// Review photos: private until the review is published; admins can hide one (modules/account/review-photos.ts).
app.post("/upload/review-photo", uploadReviewPhoto);
app.use("/reviews/*", corsFor);
app.get("/reviews/photo/:id", serveReviewPhoto);

// Server-made PDFs: shop order invoices (shop staff, the customer, admins) and earnings statements (modules/seller/documents.ts).
app.use("/pdf/*", corsFor);
app.get("/pdf/invoice/:id", invoicePdfRoute);
app.get("/pdf/statement", statementPdfRoute);
app.get("/pdf/report", reportPdfRoute);

// Payment provider callbacks (no cookies, verified by signature).
app.post("/webhooks/cashfree", cashfreeWebhook);
// Message delivery receipts (shared secret / Meta signature). 404 while their keys are blank.
app.post("/webhooks/msg91", (c) => msg91Webhook(c));
app.get("/webhooks/whatsapp", (c) => whatsappVerify(c));
app.post("/webhooks/whatsapp", (c) => whatsappWebhook(c));

// Development only: read the last OTP sent to a phone, so sign-in works without an SMS provider.
if (!isProd) {
  app.use("/dev/*", corsFor);
  app.get("/dev/otp", (c) => {
    const phone = c.req.query("phone") ?? "";
    const hit = devOtpOutbox.get(phone);
    return c.json(hit && Date.now() - hit.at < 5 * 60_000 ? { code: hit.code } : { code: null });
  });
  // Stands in for the admin review screen (phase 2): approves the signed-in person's own shop.
  app.post("/dev/approve-my-shop", async (c) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
    if (!session) return c.json({ message: "Please sign in again." }, 401);
    const r = await db.execute(sql`
      update sellers set status = 'active', approved_at = now(), updated_at = now()
      where owner_user_id = ${session.user.id} and status = 'kyc_pending' returning id`);
    if (!r.rows[0])
      return c.json({ message: "No shop is waiting for review on this account." }, 409);
    await db.execute(
      sql`update users set role = 'seller' where id = ${session.user.id} and role = 'customer'`,
    );
    await db.execute(
      sql`update seller_kyc_documents set status = 'approved', reviewed_at = now() where seller_id = ${r.rows[0].id as string} and status = 'pending'`,
    );
    return c.json({ ok: true });
  });
  // Stands in for the admin's product approval queue (phase 2): approves the signed-in seller's own waiting products.
  app.post("/dev/approve-my-products", async (c) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
    if (!session) return c.json({ message: "Please sign in again." }, 401);
    const r = await db.execute(sql`
      update products p set status = 'active', updated_at = now()
      from stores s join seller_members m on m.seller_id = s.seller_id
      where p.store_id = s.id and m.user_id = ${session.user.id} and p.status = 'pending_review' returning p.id`);
    // Edits to live listings that are waiting for approval.
    const pending = await db.execute<{
      id: string;
      pending_changes: Parameters<typeof applyProductChanges>[2];
    }>(sql`
      select p.id, p.pending_changes from products p join stores s on s.id = p.store_id join seller_members m on m.seller_id = s.seller_id
      where m.user_id = ${session.user.id} and p.pending_changes is not null`);
    for (const p of pending.rows)
      await db.transaction((tx) => applyProductChanges(tx, p.id, p.pending_changes));
    return c.json({ approved: r.rows.length + pending.rows.length });
  });
}

app.use("/rpc/*", async (c, next) => {
  const requestId = c.req.header("x-request-id") ?? randomUUID();
  // Procedures hand these to Better Auth (account.changePassword, setPassword, phone change, admin MFA), which makes
  // new sessions and stores x-tb-client-ip as their address: never the client's own copy (lib/client-ip.ts).
  const headers = authHeaders(c);
  const session = await auth.api.getSession({ headers }).catch(() => null);
  const resHeaders = new Headers();
  const { matched, response } = await rpc.handle(c.req.raw, {
    prefix: "/rpc",
    context: {
      db,
      requestId,
      ip: requestIp(c),
      headers,
      session,
      resHeaders,
    },
  });
  if (matched) {
    for (const [k, v] of resHeaders) response.headers.set(k, v);
    response.headers.set("x-request-id", requestId);
    return c.newResponse(response.body, response);
  }
  await next();
});

app.notFound((c) => c.json({ error: "Not found" }, 404));
app.onError((err, c) => {
  console.error(err);
  if (isPermissionDenied(err)) noteSignal(db, "rls_denied");
  reportError(err, { tags: { kind: "http" }, request: { method: c.req.method, path: c.req.path } });
  return c.json({ error: isProd ? "Something went wrong" : err.message }, 500);
});

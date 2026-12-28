/**
 * Android App Links verification for the seller app (apps/seller-app/app.config.ts). Set
 * SELLER_ANDROID_SHA256_CERT_FINGERPRINTS (comma-separated, from Play Console → App signing) and, if it
 * differs, SELLER_ANDROID_APP_PACKAGE. Until the fingerprints are set the list is empty, so no app is verified
 * (see docs/integrations.md). `get_login_creds` also shares sign-in credentials for this site with the app
 * (passkeys themselves are bound to the shop domain: apps/web/src/app/.well-known).
 */
export const dynamic = "force-dynamic";

export function GET() {
  const fingerprints = (process.env.SELLER_ANDROID_SHA256_CERT_FINGERPRINTS ?? "")
    .split(",")
    .map((f) => f.trim().toUpperCase())
    .filter((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f));
  const body = fingerprints.length
    ? [
        {
          relation: [
            "delegate_permission/common.handle_all_urls",
            "delegate_permission/common.get_login_creds",
          ],
          target: {
            namespace: "android_app",
            package_name: process.env.SELLER_ANDROID_APP_PACKAGE || "in.toumunbazaar.seller",
            sha256_cert_fingerprints: fingerprints,
          },
        },
      ]
    : [];
  return Response.json(body, {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" },
  });
}

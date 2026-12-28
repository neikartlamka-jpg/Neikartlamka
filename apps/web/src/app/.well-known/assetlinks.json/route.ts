/**
 * Android App Links verification. Android fetches this to let the NEIKart app open /p/, /s/ and /orders/ links.
 * Set ANDROID_APP_PACKAGE and ANDROID_SHA256_CERT_FINGERPRINTS (comma-separated, from Play Console → App signing).
 * Until the fingerprints are set the list is empty, so no app is verified (see docs/integrations.md).
 * `get_login_creds` lets the apps use passkeys for this domain, the passkey relying party (PASSKEY_RP_ID): the
 * shop app, and the seller app once SELLER_ANDROID_SHA256_CERT_FINGERPRINTS is set (its links stay on the
 * seller website).
 */
export const dynamic = "force-dynamic";

const fingerprintsFrom = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((f) => f.trim().toUpperCase())
    .filter((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f));

export function GET() {
  const fingerprints = fingerprintsFrom(process.env.ANDROID_SHA256_CERT_FINGERPRINTS);
  const sellerFingerprints = fingerprintsFrom(process.env.SELLER_ANDROID_SHA256_CERT_FINGERPRINTS);
  const body = [
    ...(fingerprints.length
      ? [
          {
            relation: [
              "delegate_permission/common.handle_all_urls",
              "delegate_permission/common.get_login_creds",
            ],
            target: {
              namespace: "android_app",
              package_name: process.env.ANDROID_APP_PACKAGE || "in.toumunbazaar.app",
              sha256_cert_fingerprints: fingerprints,
            },
          },
        ]
      : []),
    ...(sellerFingerprints.length
      ? [
          {
            relation: ["delegate_permission/common.get_login_creds"],
            target: {
              namespace: "android_app",
              package_name: process.env.SELLER_ANDROID_APP_PACKAGE || "in.toumunbazaar.seller",
              sha256_cert_fingerprints: sellerFingerprints,
            },
          },
        ]
      : []),
  ];
  return Response.json(body, {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" },
  });
}

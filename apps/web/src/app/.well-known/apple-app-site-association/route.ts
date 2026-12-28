/**
 * iOS Universal Links. Apple fetches this (no file extension, served as JSON) to let the NEIKart app open
 * product, shop and order links. Set APPLE_TEAM_ID (10 characters, Apple Developer → Membership) and
 * IOS_BUNDLE_ID. Until the team ID is set no app is listed (see docs/integrations.md).
 * `webcredentials` lets both apps (shop and seller) use passkeys for this domain, the passkey relying party
 * (PASSKEY_RP_ID; apps' EXPO_PUBLIC_PASSKEY_RP_ID).
 */
export const dynamic = "force-dynamic";

export function GET() {
  const team = (process.env.APPLE_TEAM_ID ?? "").trim();
  const bundle = process.env.IOS_BUNDLE_ID || "in.toumunbazaar.app";
  const sellerBundle = process.env.SELLER_IOS_BUNDLE_ID || "in.toumunbazaar.seller";
  const appIDs = /^[A-Z0-9]{10}$/.test(team) ? [`${team}.${bundle}`] : [];
  const passkeyApps = appIDs.length ? [...appIDs, `${team}.${sellerBundle}`] : [];
  const body = {
    applinks: {
      details: appIDs.length
        ? [
            {
              appIDs,
              components: [
                { "/": "/p/*", comment: "Product pages" },
                { "/": "/s/*", comment: "Shop pages" },
                { "/": "/orders/*", comment: "Order pages" },
              ],
            },
          ]
        : [],
    },
    webcredentials: { apps: passkeyApps },
  };
  return Response.json(body, {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" },
  });
}

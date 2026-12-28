/**
 * iOS Universal Links for the seller app. Apple fetches this (no file extension, served as JSON) to let the
 * NEIKart Seller app open order, product and other seller-website links (apps/seller-app/app.config.ts).
 * Set APPLE_TEAM_ID (10 characters, Apple Developer → Membership) and SELLER_IOS_BUNDLE_ID. Until the team
 * ID is set no app is listed (see docs/integrations.md).
 */
export const dynamic = "force-dynamic";

export function GET() {
  const team = (process.env.APPLE_TEAM_ID ?? "").trim();
  const bundle = process.env.SELLER_IOS_BUNDLE_ID || "in.toumunbazaar.seller";
  const appIDs = /^[A-Z0-9]{10}$/.test(team) ? [`${team}.${bundle}`] : [];
  const paths = [
    "orders",
    "products",
    "stock",
    "reviews",
    "disputes",
    "promotions",
    "reports",
    "notifications",
    "rider",
  ];
  const body = {
    applinks: {
      details: appIDs.length
        ? [
            {
              appIDs,
              components: paths.flatMap((p) => [{ "/": `/${p}` }, { "/": `/${p}/*` }]),
            },
          ]
        : [],
    },
    webcredentials: { apps: appIDs },
  };
  return Response.json(body, {
    headers: { "content-type": "application/json", "cache-control": "public, max-age=3600" },
  });
}

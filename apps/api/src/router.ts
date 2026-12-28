import { adminRouter } from "./modules/admin/router";
import { devicesRouter } from "./modules/account/devices";
import { notificationsRouter, supportRouter } from "./modules/account/notifications";
import { accountRouter } from "./modules/account/router";
import { catalogRouter } from "./modules/catalog/router";
import { checkoutRouter } from "./modules/checkout/router";
import { contentRouter } from "./modules/content/router";
import { catalogAdminRouter } from "./modules/admin/catalog-admin";
import { engagementRouter } from "./modules/engagement/router";
import { locationRouter } from "./modules/location/router";
import { onboardingRouter } from "./modules/onboarding/router";
import { ordersRouter } from "./modules/orders/router";
import { riderRouter } from "./modules/rider/router";
import { promotionsRouter } from "./modules/seller/promotions";
import { reportsRouter } from "./modules/seller/reports";
import { reviewsRouter } from "./modules/seller/reviews";
import { sellerRouter } from "./modules/seller/router";
import { staffRouter } from "./modules/seller/staff";
import { stockRouter } from "./modules/seller/stock";
import { storeRouter } from "./modules/seller/store";
import { platformRouter } from "./modules/platform/router";
import { os, rateLimit } from "./orpc";

/** Every procedure passes the rate-limit bucket first (orpc.ts `rateLimit`, gaps P12). */
export const router = os.use(rateLimit).router({
  catalog: catalogRouter,
  location: locationRouter,
  content: contentRouter,
  account: accountRouter,
  checkout: checkoutRouter,
  orders: ordersRouter,
  seller: sellerRouter,
  stock: stockRouter,
  store: storeRouter,
  reviews: reviewsRouter,
  promotions: promotionsRouter,
  reports: reportsRouter,
  rider: riderRouter,
  onboarding: onboardingRouter,
  admin: adminRouter,
  notifications: notificationsRouter,
  devices: devicesRouter,
  support: supportRouter,
  engagement: engagementRouter,
  catalogAdmin: catalogAdminRouter,
  staff: staffRouter,
  platform: platformRouter,
});

export type Router = typeof router;

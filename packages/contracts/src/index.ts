import { devicesContract, notificationsContract, supportContract } from "./account";
import { adminContract } from "./admin";
import { catalogContract, locationContract } from "./catalog";
import { contentContract } from "./content";
import { catalogAdminContract, engagementContract } from "./discovery";
import { onboardingContract } from "./onboarding";
import {
  promotionsContract,
  reportsContract,
  reviewsContract,
  riderContract,
  sellerContract,
  stockContract,
  storeContract,
} from "./seller";
import { accountContract, checkoutContract, ordersContract } from "./shop";
import { staffContract } from "./staff";
import { platformContract } from "./platform";

export * from "./common";
export * from "./constants";
export * from "./catalog";
export * from "./content";
export * from "./shop";
export * from "./seller";
export * from "./onboarding";
export * from "./admin";
export * from "./admin-ops";
export * from "./admin-core";
export * from "./admin-marketing";
export * from "./admin-website";
export * from "./admin-dashboard";
export * from "./admin-reports";
export * from "./admin-notifications";
export * from "./admin-settings";
export * from "./admin-system";
export * from "./admin-customers";
export * from "./admin-sellers";
export * from "./admin-catalog";
export * from "./admin-own-store";
export * from "./admin-inventory";
export * from "./admin-money";
export * from "./admin-orders-ext";
export * from "./admin-delivery";
export * from "./admin-commission";
export * from "./admin-staff";
export * from "./admin-security";
export * from "./seller-disputes";
export * from "./platform";
export * from "./account";
export * from "./discovery";
export * from "./order-flow";
export * from "./staff";
export * from "./returns";
export * from "./reviews";

/** The whole API surface. Implemented in apps/api, consumed by web and apps through @toumun/api-client. */
export const contract = {
  catalog: catalogContract,
  location: locationContract,
  content: contentContract,
  account: accountContract,
  checkout: checkoutContract,
  orders: ordersContract,
  seller: sellerContract,
  stock: stockContract,
  store: storeContract,
  reviews: reviewsContract,
  promotions: promotionsContract,
  reports: reportsContract,
  rider: riderContract,
  onboarding: onboardingContract,
  admin: adminContract,
  notifications: notificationsContract,
  devices: devicesContract,
  support: supportContract,
  engagement: engagementContract,
  catalogAdmin: catalogAdminContract,
  staff: staffContract,
  platform: platformContract,
};

export type Contract = typeof contract;

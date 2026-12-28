import { adminCoreRouter } from "./core";
import { adminMarketingRouter } from "./marketing";
import { adminWebsiteRouter } from "./website";
import { adminOpsRouter } from "./ops";
import { ordersAdminRouter } from "./orders";
import { overviewRouter } from "./overview";
import { peopleRouter } from "./people";
import { productsRouter } from "./products";
import { refundsAdminRouter } from "./refunds";
import { adminReturnsRouter } from "../orders/returns";
import { reviewsAdminRouter } from "./reviews";
import { sellersRouter } from "./sellers";
import { supportAdminRouter } from "./support";
import { adminWebPushRouter } from "./web-push";
import { dashboardAdminRouter } from "./dashboard";
import { reportsAdminRouter } from "./reports";
import { notificationsAdminRouter } from "./notifications";
import { platformSettingsRouter } from "./platform-settings";
import { systemAdminRouter } from "./system";
import { customersAdminRouter } from "./customers";
import { careAdminRouter } from "./care";
import { adminOwnStoreRouter } from "./own-store";
import { adminInventoryRouter } from "./inventory";
import { adminCommissionRouter } from "./commission";
import { adminStaffRouter } from "./staff";
import { orderActionsRouter } from "./order-actions";
import { deliveryAdminRouter } from "./delivery";
import "./order-exports";
import "./refund-rules";
import { moneyAdminRouter } from "./money";
import { adminSecurityRouter } from "./security";
import { adminCatalogRouter } from "./catalog";
import { adminSellerAdminRouter } from "./seller-admin";

/** Everything the admin panel calls. Each procedure checks its own permission (requireStaff in orpc.ts, matrix in @toumun/auth). */
export const adminRouter = {
  ...adminCoreRouter,
  ...adminMarketingRouter,
  ...adminWebsiteRouter,
  ...overviewRouter,
  ...sellersRouter,
  ...productsRouter,
  ...ordersAdminRouter,
  ...peopleRouter,
  ...refundsAdminRouter,
  ...adminReturnsRouter,
  ...supportAdminRouter,
  ...reviewsAdminRouter,
  ...adminOpsRouter,
  ...adminWebPushRouter,
  ...dashboardAdminRouter,
  ...reportsAdminRouter,
  ...notificationsAdminRouter,
  ...platformSettingsRouter,
  ...systemAdminRouter,
  ...customersAdminRouter,
  ...careAdminRouter,
  ...adminOwnStoreRouter,
  ...adminInventoryRouter,
  ...adminCommissionRouter,
  ...adminStaffRouter,
  ...orderActionsRouter,
  ...deliveryAdminRouter,
  ...moneyAdminRouter,
  ...adminSecurityRouter,
  ...adminCatalogRouter,
  ...adminSellerAdminRouter,
};

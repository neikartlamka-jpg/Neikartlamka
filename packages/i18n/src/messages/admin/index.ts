import { adminCustomers } from "./customers";
import { adminDashboard } from "./dashboard";
import { adminDelivery } from "./delivery";
import { adminMarketing } from "./marketing";
import { adminMoney } from "./money";
import { adminNotifications } from "./notifications";
import { adminOrders } from "./orders";
import { adminProducts } from "./products";
import { adminReports } from "./reports";
import { adminSellers } from "./sellers";
import { adminSettings } from "./settings";
import { adminShell } from "./shell";
import { adminStaff } from "./staff";
import { adminCommission } from "./commission";
import { adminSystem } from "./system";
import { adminWebsite } from "./website";
import { adminOwnStore } from "./own-store";
import { adminInventory } from "./inventory";

/**
 * One file per admin module, so several people can add copy at once without touching the same file.
 * Already wired: add keys to your module's file; only add a line here for a brand-new module file.
 * `admin.test.ts` fails if two files (or en-admin.ts) define the same key.
 */
export const adminModuleCatalogues = {
  shell: adminShell,
  dashboard: adminDashboard,
  orders: adminOrders,
  products: adminProducts,
  sellers: adminSellers,
  customers: adminCustomers,
  money: adminMoney,
  marketing: adminMarketing,
  notifications: adminNotifications,
  website: adminWebsite,
  delivery: adminDelivery,
  reports: adminReports,
  staff: adminStaff,
  commission: adminCommission,
  settings: adminSettings,
  system: adminSystem,
  ownStore: adminOwnStore,
  inventory: adminInventory,
} as const;

export const adminModules = {
  ...adminShell,
  ...adminDashboard,
  ...adminOrders,
  ...adminProducts,
  ...adminSellers,
  ...adminCustomers,
  ...adminMoney,
  ...adminMarketing,
  ...adminNotifications,
  ...adminWebsite,
  ...adminDelivery,
  ...adminReports,
  ...adminStaff,
  ...adminCommission,
  ...adminSettings,
  ...adminSystem,
  ...adminOwnStore,
  ...adminInventory,
} as const;

import { defineConfig } from "vitest/config";
import { testDatabaseUrl } from "./test/setup/test-db.ts";

/**
 * API integration tests run in-process against a separate database (never the dev one):
 * test/setup/global-setup.ts creates `<dev db>_test`, migrates and seeds it before each run.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts", "src/**/*.test.ts"],
    globalSetup: ["./test/setup/global-setup.ts"],
    // One database for the whole run: files run one after another so stock and ledger assertions stay exact.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: testDatabaseUrl(),
      BETTER_AUTH_SECRET: "test-only-secret-test-only-secret-0123456789",
      WEB_URL: "http://localhost:3000",
      SELLER_WEB_URL: "http://localhost:3001",
      ADMIN_URL: "http://localhost:3002",
      // The owner's account (admin-auth and admin-staff tests sync it): staff management never changes it.
      ADMIN_EMAIL: "owner@neikart.test",
      API_URL: "http://localhost:4000",
      // No Cashfree keys: checkout uses the built-in payment simulator. The webhook secret is set so its signature check can be tested.
      CASHFREE_APP_ID: "",
      CASHFREE_SECRET_KEY: "",
      CASHFREE_ENV: "sandbox",
      CASHFREE_WEBHOOK_SECRET: "test_webhook_secret",
      CASHFREE_PAYOUT_CLIENT_ID: "",
      CASHFREE_PAYOUT_CLIENT_SECRET: "",
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
      COOKIE_DOMAIN: "",
      // Tests give each sign-in its own address through X-Forwarded-For (one hop, as our own proxy would add it).
      TRUSTED_PROXY: "proxy",
      // Delivery-receipt webhooks (modules/messaging/delivery-webhooks.ts) are switched on so their checks can be tested.
      MSG91_WEBHOOK_SECRET: "test_msg91_secret",
      WHATSAPP_APP_SECRET: "test_whatsapp_app_secret",
      WHATSAPP_VERIFY_TOKEN: "test_whatsapp_verify",
    },
  },
});

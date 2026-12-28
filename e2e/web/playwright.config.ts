import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests for the customer and seller websites, run against the local dev stack with demo data
 * (`pnpm db:reset`, then the API, web and seller-web dev servers). Sign-in codes come from the API's
 * development-only `/dev/otp` route, so no SMS provider is needed.
 */
const CI = Boolean(process.env.CI);

export default defineConfig({
  testDir: "./tests",
  globalSetup: "./global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Locally, use the installed Google Chrome instead of downloading a browser.
    ...(CI ? {} : { channel: "chrome" }),
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "phone",
      dependencies: ["setup"],
      use: { ...devices["Pixel 7"], ...(CI ? {} : { channel: "chrome" }) },
    },
    {
      name: "desktop",
      dependencies: ["setup"],
      use: { ...devices["Desktop Chrome"], ...(CI ? {} : { channel: "chrome" }) },
    },
  ],
  webServer: [
    {
      command: "pnpm --filter @toumun/api dev",
      url: "http://localhost:4000/up",
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      command: "pnpm --filter @toumun/web dev",
      url: "http://localhost:3000",
      reuseExistingServer: true,
      timeout: 180_000,
    },
    {
      command: "pnpm --filter @toumun/seller-web dev",
      url: "http://localhost:3001/signin",
      reuseExistingServer: true,
      timeout: 180_000,
    },
    {
      command: "pnpm --filter @toumun/admin-web dev",
      url: "http://localhost:3002/adminowner/signin",
      reuseExistingServer: true,
      timeout: 180_000,
    },
  ],
});

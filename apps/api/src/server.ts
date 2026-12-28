import { serve } from "@hono/node-server";
import { app } from "./app";
import { db } from "./db";
import { env } from "./env";
import { integrationSummary } from "./lib/integrations";
import { reportError } from "./lib/sentry";
import { syncAdminFromEnv, syncDemoStaff } from "./modules/admin/password-sign-in";

// The owner's admin account comes from ADMIN_EMAIL / ADMIN_PASSWORD_HASH (there is no staff sign-up). In development
// ADMIN_TOTP_SECRET may also provision the owner's authenticator (refused in production, see env.ts).
await syncAdminFromEnv(db, env.ADMIN_EMAIL, env.ADMIN_PASSWORD_HASH, env.ADMIN_TOTP_SECRET)
  .then((id) => id && console.info(`Admin account ready for ${env.ADMIN_EMAIL}`))
  .catch((e: unknown) => console.error("Could not set up the admin account from env", e));
// Development only (ADMIN_TOTP_SECRET is refused in production): demo support/finance/catalogue staff can sign in.
await syncDemoStaff(db, env.ADMIN_PASSWORD_HASH, env.ADMIN_TOTP_SECRET)
  .then((emails) => emails.length && console.info(`Demo staff can sign in: ${emails.join(", ")}`))
  .catch((e: unknown) => console.error("Could not set up the demo staff accounts", e));

console.info(integrationSummary());
process.on("unhandledRejection", (e) => {
  console.error("unhandledRejection", e);
  reportError(e, { tags: { kind: "unhandledRejection", process: "api" } });
});

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.info(`API ready on http://localhost:${info.port}`);
});
// Keep idle connections open longer than browsers and proxies do (Node's default is 5 s), so a reused connection
// isn't closed under a request in flight ("Failed to fetch" on a POST after a short pause). Headers must be the larger.
if ("keepAliveTimeout" in server) {
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
}

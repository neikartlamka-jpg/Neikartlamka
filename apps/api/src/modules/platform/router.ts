import { sql } from "drizzle-orm";
import { platformConfigFor } from "../../lib/platform-config";
import { os } from "../../orpc";

/**
 * Public platform config for the website and the apps (phase2plan.md 4.15): forced update, maintenance banner and
 * feature flags. Works signed out; when signed in, flags use the account's roles and id (else the device id).
 */
const config = os.platform.config.handler(async ({ input, context }) => {
  const s = context.session;
  let roles: string | null = null;
  if (s) {
    const r = await context.db.execute<{ role: string }>(sql`select role from users where id = ${s.user.id}`);
    roles = r.rows[0]?.role ?? null;
  }
  return platformConfigFor(
    context.db,
    { app: input.app, platform: input.platform, version: input.version },
    {
      id: s?.user.id ?? input.deviceId ?? null,
      roles: roles ?? "guest",
      locality: input.locality ?? null,
      platform: input.platform,
      appVersion: input.version ?? null,
    },
  );
});

export const platformRouter = { config };

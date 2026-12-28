import { sql } from "drizzle-orm";
import { os, requireUser } from "../../orpc";

/**
 * Expo push tokens for the customer and seller apps (devices table). A token belongs to one account at a
 * time: signing in to another account on the same phone moves it. Order updates are pushed by the worker.
 */
const register = os.devices.register.use(requireUser).handler(async ({ input, context }) => {
  await context.db.execute(sql`
    insert into devices (user_id, push_token, platform, app, app_version)
    values (${context.user.id}, ${input.token}, ${input.platform}, ${input.app}, ${input.appVersion ?? null})
    on conflict (push_token) do update set user_id = excluded.user_id, platform = excluded.platform, app = excluded.app,
      app_version = excluded.app_version, last_seen_at = now()`);
  return { ok: true as const };
});

/** Sign-out: stop pushing to this phone. Only the owner's own token is removed. */
const unregister = os.devices.unregister.use(requireUser).handler(async ({ input, context }) => {
  await context.db.execute(sql`delete from devices where push_token = ${input.token} and user_id = ${context.user.id}`);
  return { ok: true as const };
});

export const devicesRouter = { register, unregister };

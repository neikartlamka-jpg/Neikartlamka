import { sql } from "drizzle-orm";
import type { Db } from "../db";

/**
 * One counter row per day, event and method for the admin dashboard's "OTPs sent / sign-ins by method"
 * (phase1plan.md 9.13). Fire and forget: a failed count never fails a sign-in. A staff account signing in with
 * email and password (the admin panel) is counted as "admin_password".
 */
export function recordAuthEvent(
  db: Db,
  e: { event: "otp_sent" | "sign_in"; method: string; userId?: string },
): void {
  void (async () => {
    let method = e.method.replace(/[^a-z0-9_]/gi, "").slice(0, 30) || "other";
    if (e.event === "sign_in" && method === "email" && e.userId) {
      const r = await db.execute<{ staff: boolean }>(sql`
        select (',' || role || ',' like '%,admin,%' or ',' || role || ',' like '%,superadmin,%') as staff from users where id = ${e.userId}`);
      if (r.rows[0]?.staff) method = "admin_password";
    }
    await db.execute(sql`
      insert into auth_daily_stats (day, event, method, count)
      values ((now() at time zone 'Asia/Kolkata')::date, ${e.event}, ${method}, 1)
      on conflict (day, event, method) do update set count = auth_daily_stats.count + 1`);
  })().catch((err) =>
    console.warn("[auth-stats] not counted:", err instanceof Error ? err.message : err),
  );
}

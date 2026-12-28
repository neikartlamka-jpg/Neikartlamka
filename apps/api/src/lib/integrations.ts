import { env } from "../env";
import { cashfreeEnabled, cashfreeMode, cashfreePayoutsEnabled } from "./cashfree";

/** One start-up line saying which outside services are live and which use their local fallback. No secrets. */
export function integrationSummary(): string {
  const items: [string, boolean, string][] = [
    [
      cashfreeEnabled ? `cashfree(${cashfreeMode})` : "cashfree",
      cashfreeEnabled,
      "payment simulator",
    ],
    ["cashfree-payouts", cashfreePayoutsEnabled, "bank accounts checked by hand"],
    [
      "msg91-otp",
      Boolean(env.MSG91_AUTH_KEY && env.MSG91_OTP_TEMPLATE_ID),
      "OTP printed to console",
    ],
    ["msg91-sms", Boolean(env.MSG91_AUTH_KEY), "SMS printed to console"],
    ["smtp", Boolean(env.SMTP_URL), "email printed to console"],
    ["google", Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), "button hidden"],
    ["storage", env.STORAGE_DRIVER === "s3", "local disk"],
    [
      "whatsapp",
      Boolean(env.WHATSAPP_ENABLED && env.WHATSAPP_PHONE_ID && env.WHATSAPP_ACCESS_TOKEN),
      "logged only",
    ],
    ["expo-push", true, ""],
    ["sentry", Boolean(env.SENTRY_DSN), "console only"],
    ["heartbeat", Boolean(env.BETTER_STACK_HEARTBEAT_URL), "off"],
  ];
  const live = items
    .filter(([, on]) => on)
    .map(([n]) => (n === "expo-push" && env.EXPO_ACCESS_TOKEN ? "expo-push(token)" : n));
  const fallback = items.filter(([, on]) => !on).map(([n, , f]) => `${n}(${f})`);
  return `Integrations live: ${live.join(", ") || "none"} | fallback: ${fallback.join(", ") || "none"}`;
}

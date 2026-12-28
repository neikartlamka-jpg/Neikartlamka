import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

/*
 * Headers on the app's sign-in calls. `x-toumun-client: app` gives the session the app length (sliding
 * 60 days instead of the website's 30) and `x-device-id` lets the API limit code requests per install
 * (apps/api/src/lib/otp-guard.ts). The id is random, stays on this phone and identifies nothing else.
 */

const KEY = "tb_device_id";
let cached: string | null = null;

export async function deviceId(): Promise<string> {
  if (cached) return cached;
  try {
    const stored = await SecureStore.getItemAsync(KEY);
    if (stored && /^[A-Za-z0-9_-]{8,64}$/.test(stored)) return (cached = stored);
  } catch {
    // Fall through and make a new one.
  }
  const fresh = Array.from(Crypto.getRandomBytes(16), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  cached = fresh;
  await SecureStore.setItemAsync(KEY, fresh).catch(() => undefined);
  return fresh;
}

export async function appAuthHeaders(): Promise<Record<string, string>> {
  return { "x-toumun-client": "app", "x-device-id": await deviceId() };
}

import { API_URL, clientApi } from "./client-api";

/** This browser stops getting admin push alerts: the next person at this computer shouldn't see them. */
async function dropPushSubscription() {
  try {
    if (!("serviceWorker" in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await clientApi.admin.webPushUnsubscribe({ endpoint: sub.endpoint }).catch(() => undefined);
    await sub.unsubscribe();
  } catch {
    // Signing out must never fail because of push.
  }
}

/** Ends the session (Better Auth clears its cookies) after turning off this browser's push alerts. */
export async function signOut() {
  await dropPushSubscription();
  await fetch(`${API_URL}/api/auth/sign-out`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
}

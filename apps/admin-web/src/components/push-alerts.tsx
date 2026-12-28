"use client";

import { ta } from "@toumun/i18n/admin";
import { useEffect, useState } from "react";
import { BellRinging, BellSlash } from "@phosphor-icons/react";
import { Button } from "@toumun/ui-web";
import { withBase } from "@/lib/base-path";
import { clientApi, errorMessage } from "@/lib/client-api";
import { toast } from "./toast";

type State = "checking" | "unsupported" | "blocked" | "off" | "on";

/** The VAPID public key (base64url) as the bytes PushManager.subscribe wants. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const supported = () =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

/** The panel's own service worker, scoped to the hidden base path (public/sw.js). */
const SW_URL = withBase("/sw.js");
const SW_SCOPE = withBase("/");

/** What the server stores: the endpoint and the browser's two keys. */
function forServer(sub: PushSubscription) {
  const j = sub.toJSON();
  return {
    endpoint: sub.endpoint,
    expirationTime: j.expirationTime ?? null,
    keys: { p256dh: j.keys?.p256dh ?? "", auth: j.keys?.auth ?? "" },
  };
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/**
 * Settings → Push alerts (AD1): a sale alert on this computer or phone even when the panel isn't open.
 * Permission is only ever asked from the button press, never on page load.
 */
export function PushAlerts({ publicKey }: { publicKey: string }) {
  const [state, setState] = useState<State>("checking");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      if (!supported()) return setState("unsupported");
      if (Notification.permission === "denied") return setState("blocked");
      try {
        const sub = await currentSubscription();
        if (!live) return;
        if (sub && Notification.permission === "granted") {
          setState("on");
          // Keep the server's copy current (it moves to whoever turned alerts on here last).
          void clientApi.admin.webPushSubscribe(forServer(sub)).catch(() => undefined);
        } else setState("off");
      } catch {
        if (live) setState("off");
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  async function turnOn() {
    setBusy(true);
    setError(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "blocked" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.register(SW_URL, {
        scope: SW_SCOPE,
        updateViaCache: "none",
      });
      await navigator.serviceWorker.ready;
      const options = { userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) };
      let sub: PushSubscription;
      try {
        sub = await reg.pushManager.subscribe(options);
      } catch {
        // Subscribed earlier with another server key: start over with this one.
        await (await reg.pushManager.getSubscription())?.unsubscribe();
        sub = await reg.pushManager.subscribe(options);
      }
      await clientApi.admin.webPushSubscribe(forServer(sub));
      setState("on");
      toast(ta("admin.push.onToast"));
    } catch (e) {
      setError(errorMessage(e, ta("admin.push.failed")));
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setError(null);
    try {
      const sub = await currentSubscription();
      if (sub) {
        await clientApi.admin.webPushUnsubscribe({ endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
      setState("off");
      toast(ta("admin.push.offToast"));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-body-sm text-ink-2">{ta("admin.push.intro")}</p>
      {state === "checking" ? (
        <p className="text-body-sm text-ink-3" role="status">
          {ta("admin.push.checking")}
        </p>
      ) : state === "unsupported" ? (
        <p className="rounded-sm bg-sunken px-3 py-2.5 text-body-sm text-ink-2">
          {ta("admin.push.unsupported")}
        </p>
      ) : state === "blocked" ? (
        <p className="rounded-sm bg-warning-subtle px-3 py-2.5 text-body-sm text-warning">
          {ta("admin.push.blocked")}
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={
              state === "on"
                ? "inline-flex items-center gap-1.5 text-body-sm font-medium text-success"
                : "inline-flex items-center gap-1.5 text-body-sm text-ink-2"
            }
          >
            {state === "on" ? (
              <BellRinging size={18} aria-hidden />
            ) : (
              <BellSlash size={18} aria-hidden />
            )}
            {state === "on" ? ta("admin.push.on") : ta("admin.push.off")}
          </span>
          {state === "on" ? (
            <Button size="sm" variant="secondary" loading={busy} onClick={turnOff}>
              {ta("admin.push.turnOff")}
            </Button>
          ) : (
            <Button size="sm" loading={busy} onClick={turnOn}>
              {ta("admin.push.turnOn")}
            </Button>
          )}
        </div>
      )}
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { BellRinging, SpeakerHigh, SpeakerSlash } from "@phosphor-icons/react";
import { ORPCError } from "@toumun/api-client";
import { cn } from "@toumun/ui-web";
import { ts } from "@toumun/i18n/seller";
import { clientApi } from "@/lib/client-api";
import { money } from "@/lib/format";
import { playChime, unlockChime, unlockChimeOnFirstGesture } from "@/lib/order-chime";

/**
 * New-order alert on the seller website (SW2, phase1plan.md: "Push (loud) + seller web alert"). While any shop
 * page is open it checks for orders waiting to be accepted (every 20 s; the browser may slow this down in a
 * background tab). When one arrives it plays a short chime (unless muted here), shows the count in the tab title,
 * and, if the seller allowed it, a browser notification. Permission is only asked from the "Turn on order alerts"
 * button, never on page load.
 */

const POLL_MS = 20_000;
const SOUND_KEY = "neikart.orderSound";
const SEEN_KEY = "neikart.seenNewOrders";
const ALERTED_KEY = "neikart.alertedOrders";

// Mute setting, stored on this browser and shared by every open tab.
const soundListeners = new Set<() => void>();
const soundOn = () => {
  try {
    return localStorage.getItem(SOUND_KEY) !== "off";
  } catch {
    return true;
  }
};
function setSound(on: boolean) {
  try {
    localStorage.setItem(SOUND_KEY, on ? "on" : "off");
  } catch {
    /* private mode: the choice lasts for this page only */
  }
  soundListeners.forEach((l) => l());
}
function subscribeSound(l: () => void) {
  soundListeners.add(l);
  const onStorage = (e: StorageEvent) => e.key === SOUND_KEY && l();
  window.addEventListener("storage", onStorage);
  return () => {
    soundListeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

type Permission = NotificationPermission | "unsupported";
const notificationsSupported = () => typeof window !== "undefined" && "Notification" in window;

/** Orders already alerted in any tab of this browser (last hour), so two open tabs ring once. */
function claimAlert(ids: string[]): string[] {
  try {
    const now = Date.now();
    const raw = JSON.parse(localStorage.getItem(ALERTED_KEY) ?? "{}") as Record<string, number>;
    const kept = Object.fromEntries(Object.entries(raw).filter(([, t]) => now - t < 3_600_000));
    const fresh = ids.filter((id) => !(id in kept));
    for (const id of fresh) kept[id] = now;
    localStorage.setItem(ALERTED_KEY, JSON.stringify(kept));
    return fresh;
  } catch {
    return ids;
  }
}

function loadSeen(): Set<string> | null {
  try {
    const raw = sessionStorage.getItem(SEEN_KEY);
    return raw ? new Set(JSON.parse(raw) as string[]) : null;
  } catch {
    return null;
  }
}
function saveSeen(ids: Set<string>) {
  try {
    sessionStorage.setItem(SEEN_KEY, JSON.stringify([...ids].slice(-200)));
  } catch {
    /* ignore */
  }
}

/** "(3) Orders | NEIKart Seller Hub": kept on the tab title even when a page changes the title. */
const COUNT_PREFIX = /^\(\d+\+?\) /;
function titleWithCount(n: number) {
  const base = document.title.replace(COUNT_PREFIX, "");
  const want = n > 0 ? `(${n > 99 ? "99+" : n}) ${base}` : base;
  if (document.title !== want) document.title = want;
}

export function OrderAlerts({ initialNew }: { initialNew: number }) {
  const router = useRouter();
  const [waiting, setWaiting] = useState(initialNew);
  const [permission, setPermission] = useState<Permission>("unsupported");
  const sound = useSyncExternalStore(subscribeSound, soundOn, () => true);
  const soundRef = useRef(sound);
  const waitingRef = useRef(waiting);

  useEffect(() => {
    soundRef.current = sound;
  }, [sound]);

  // What the browser allows is only known in the browser.
  useEffect(() => {
    const t = setTimeout(() =>
      setPermission(notificationsSupported() ? Notification.permission : "unsupported"),
    );
    return () => clearTimeout(t);
  }, []);

  useEffect(() => unlockChimeOnFirstGesture(), []);

  // Count in the tab title.
  useEffect(() => {
    waitingRef.current = waiting;
    titleWithCount(waiting);
    const head = document.querySelector("head");
    if (!head) return;
    const watch = new MutationObserver(() => titleWithCount(waitingRef.current));
    watch.observe(head, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [waiting]);
  useEffect(() => () => titleWithCount(0), []);

  // Check for new orders.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let seen = loadSeen();

    const alert = (
      fresh: { id: string; subOrderNo: string; totalPaise: number }[],
      total: number,
    ) => {
      const mine = new Set(claimAlert(fresh.map((o) => o.id)));
      const ours = fresh.filter((o) => mine.has(o.id));
      if (!ours.length) return;
      if (soundRef.current) playChime();
      if (
        notificationsSupported() &&
        Notification.permission === "granted" &&
        document.visibilityState !== "visible"
      ) {
        const one = ours.length === 1 ? ours[0]! : null;
        try {
          const n = new Notification(
            one
              ? ts("seller.orders.alert.newOrder", { orderNo: one.subOrderNo })
              : ts("seller.orders.alert.newOrders", { count: ours.length }),
            {
              body: one
                ? `${ts("seller.orders.alert.acceptSoon", { amount: money(one.totalPaise) })}${total > 1 ? ` ${ts("seller.orders.alert.ordersWaiting", { count: total })}` : ""}`
                : ts("seller.orders.alert.waitingToAccept", { count: total }),
              tag: "neikart-new-orders",
              icon: "/brand/mark-192.webp",
            },
          );
          n.onclick = () => {
            window.focus();
            router.push("/orders");
            n.close();
          };
        } catch {
          /* Some phone browsers only show notifications from a service worker: the chime and title still work. */
        }
      }
    };

    const check = async () => {
      try {
        const rows = await clientApi.seller.orders({ tab: "new" });
        if (stopped) return;
        const ids = new Set(rows.map((r) => r.id));
        setWaiting(rows.length);
        // The first check on this tab only notes what is already waiting.
        if (seen) {
          const known = seen;
          const fresh = rows.filter((r) => !known.has(r.id));
          if (fresh.length) {
            alert(fresh, rows.length);
            router.refresh();
          }
        }
        seen = new Set([...(seen ?? []), ...ids]);
        saveSeen(seen);
      } catch (e) {
        // Signed out or no longer allowed to see orders: stop checking.
        if (e instanceof ORPCError && (e.status === 401 || e.status === 403)) {
          stopped = true;
          return;
        }
      }
      if (!stopped) timer = setTimeout(check, POLL_MS);
    };
    timer = setTimeout(check, 0);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [router]);

  async function turnOnAlerts() {
    unlockChime();
    if (!notificationsSupported()) return;
    const p = await Notification.requestPermission();
    setPermission(p);
    if (p === "granted") playChime();
  }

  const setUp = permission !== "default" || !notificationsSupported();
  const iconBtn =
    "inline-flex size-10 items-center justify-center rounded-sm text-ink-2 transition-colors duration-100 hover:bg-sunken hover:text-ink max-[359px]:size-9";
  return (
    <div className="flex items-center gap-1">
      {permission === "default" ? (
        <button
          type="button"
          onClick={() => void turnOnAlerts()}
          // Phones and tablets: no second bell next to the notifications bell (and room for the search box); the sound
          // switch below does this job there.
          className="hidden h-10 items-center gap-1.5 rounded-sm px-2 text-body-sm font-medium text-navy transition-colors duration-100 hover:bg-navy-subtle lg:inline-flex"
        >
          <BellRinging size={18} aria-hidden />
          {ts("seller.orders.alert.turnOn")}
        </button>
      ) : null}
      {/* Mute switch. Once alerts are set up (or on desktop, where the text button above asks for them) it only
          turns the chime on and off. On phones and tablets before set-up it is the one alerts control: the first tap
          asks. */}
      {!setUp ? (
        <button
          type="button"
          aria-label={ts("seller.orders.alert.turnOn")}
          title={ts("seller.orders.alert.turnOn")}
          onClick={() => {
            unlockChime();
            setSound(true);
            void turnOnAlerts();
          }}
          className={cn(iconBtn, "lg:hidden")}
        >
          <SpeakerHigh size={20} aria-hidden />
        </button>
      ) : null}
      <button
        type="button"
        aria-pressed={sound}
        aria-label={
          sound ? ts("seller.orders.alert.soundOnLabel") : ts("seller.orders.alert.soundOffLabel")
        }
        title={sound ? ts("seller.orders.alert.muteTitle") : ts("seller.orders.alert.unmuteTitle")}
        onClick={() => {
          unlockChime();
          setSound(!sound);
          if (!sound) playChime();
        }}
        className={cn(iconBtn, !setUp && "hidden lg:inline-flex", !sound && "text-ink-3")}
      >
        {sound ? <SpeakerHigh size={20} aria-hidden /> : <SpeakerSlash size={20} aria-hidden />}
      </button>
      <span className="sr-only" aria-live="polite">
        {waiting > 0 ? ts("seller.orders.alert.waitingLive", { count: waiting }) : ""}
      </span>
    </div>
  );
}

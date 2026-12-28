import { useSyncExternalStore } from "react";
import { AppState, Platform, Vibration, type NativeEventSubscription } from "react-native";
import type { AudioPlayer } from "expo-audio";
import ringtone from "../../assets/sounds/new_order.wav";

/*
 * A new order that arrives while the app is open keeps ringing until the seller acknowledges it (gaps SAP1):
 * the NEIKart ringtone (scripts/make-new-order-sound.mjs) loops with a long vibration until they tap "Seen"
 * or open the order (components/new-order-alert.tsx, or the notification itself), for at most 2 minutes.
 * Closed or in the background, the push's own channel rings instead (src/lib/push.ts).
 *
 * Silent mode: on iPhone the ring follows the Ring/Silent switch (playsInSilentMode: false), and only the
 * vibration is left. Android has no such switch for app sounds; the ring plays at the media volume there.
 */

/** Long enough to be heard at a busy counter, short enough not to ring forever on an unattended phone. */
export const RING_CAP_MS = 2 * 60 * 1000;
const VIBRATION = [0, 600, 250, 600, 1500];

export interface PendingOrders {
  /** New orders since the last acknowledgement. */
  count: number;
  title: string;
  body: string;
  /** Seller-website path of the latest one (data.href), opened by "Open". */
  href: string | null;
  /** False once the 2-minute cap or leaving the app stopped the sound; the "Seen" bar stays. */
  ringing: boolean;
}

let pending: PendingOrders | null = null;
const listeners = new Set<() => void>();
const set = (next: PendingOrders | null) => {
  pending = next;
  for (const l of listeners) l();
};

let player: AudioPlayer | null = null;
let capTimer: ReturnType<typeof setTimeout> | null = null;
let appStateSub: NativeEventSubscription | null = null;

function stopSound() {
  if (capTimer) clearTimeout(capTimer);
  capTimer = null;
  appStateSub?.remove();
  appStateSub = null;
  Vibration.cancel();
  try {
    player?.pause();
    player?.remove();
  } catch {
    // Already released.
  }
  player = null;
}

async function startSound(): Promise<boolean> {
  if (player) return true;
  try {
    const audio = await import("expo-audio");
    await audio.setAudioModeAsync({
      playsInSilentMode: false,
      shouldPlayInBackground: false,
      interruptionMode: "mixWithOthers",
    });
    const p = audio.createAudioPlayer(ringtone);
    p.loop = true;
    p.volume = 1;
    p.play();
    player = p;
    return true;
  } catch {
    // A build without expo-audio: the notification's own sound plays once instead.
    return false;
  }
}

/**
 * Called by the foreground notification handler for a new order. Returns true when the app rings itself (so
 * the notification shouldn't play its sound on top).
 */
export async function ringForNewOrder(info: {
  title: string;
  body: string;
  href: string | null;
}): Promise<boolean> {
  if (Platform.OS === "web") return false;
  set({ count: (pending?.count ?? 0) + 1, ...info, ringing: true });
  const ringing = await startSound();
  Vibration.vibrate(VIBRATION, true);
  if (capTimer) clearTimeout(capTimer);
  capTimer = setTimeout(quiet, RING_CAP_MS);
  appStateSub ??= AppState.addEventListener("change", (s) => {
    if (s === "background") quiet();
  });
  return ringing;
}

/** Stops the sound but keeps the "Seen" bar (cap reached, or the app went to the background). */
function quiet() {
  stopSound();
  if (pending?.ringing) set({ ...pending, ringing: false });
}

/** "Seen", "Open" or a tap on a new-order notification: stop ringing and clear the bar. */
export function acknowledgeNewOrders(): void {
  stopSound();
  if (pending) set(null);
}

export function usePendingNewOrders(): PendingOrders | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => pending,
    () => null,
  );
}

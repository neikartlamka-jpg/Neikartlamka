import { AD_VIEW_MIN_SHARE, AD_VIEWABILITY_CONFIG, createAdViewTracker } from "@toumun/utils/ad-viewability";
import * as Crypto from "expo-crypto";
import { useFocusEffect } from "expo-router";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AppState,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import type { ViewToken } from "@shopify/flash-list";
import { API_URL } from "./api-client-factory";
import { deviceId } from "./client-id";

/*
 * Paid placements (admin Marketing → Advertisements) in the app: the same rule as the website
 * (@toumun/utils/ad-viewability): a view counts once half the card has been on screen for a second, a click when
 * the card is opened. Both are sent to the API without waiting (POST /ads/:id/v and /ads/:id/c, 204) and a slow or
 * failed call is simply dropped: opening a card never waits for it.
 *
 * No personal data: the body is a hash of this install's random id (lib/client-id.ts) made only for this, so the
 * ad counter can't be linked to the id the app sends elsewhere. The API drops repeats and obvious bots.
 */

let tokenPromise: Promise<string> | null = null;
function adToken(): Promise<string> {
  tokenPromise ??= deviceId()
    .then((id) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `neikart-ads|${id}`))
    .catch(() => {
      tokenPromise = null;
      return "";
    });
  return tokenPromise;
}

function send(adId: string, kind: "v" | "c") {
  void (async () => {
    const token = await adToken();
    if (!token) return;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 4_000);
    try {
      // Plain text, no custom headers: the app on the web sends it without a CORS preflight.
      await fetch(`${API_URL}/ads/${encodeURIComponent(adId)}/${kind}`, {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: token,
        signal: abort.signal,
        credentials: "omit",
      });
    } catch {
      // Offline or slow: a lost count is better than a waiting customer.
    } finally {
      clearTimeout(timer);
    }
  })();
}

/** Call as a paid card is opened (before navigating; it never waits). Does nothing for unpaid cards. */
export function adClicked(adId: string | null | undefined) {
  if (adId) send(adId, "c");
}

const tracker = createAdViewTracker((adId) => send(adId, "v"));

// Vertical position ---------------------------------------------------------------------------------------------

interface Viewport {
  readonly top: number;
  readonly height: number;
  /** The screen is focused and the app is in the foreground. */
  readonly active: boolean;
  subscribe(listener: () => void): () => void;
}

const ViewportContext = createContext<Viewport | null>(null);

/**
 * For the screen's vertical ScrollView: its scroll position and height, read from onScroll (throttled with
 * scrollEventThrottle) and onLayout, never measured per frame. Rails inside use it to tell whether they are on
 * screen at all; each rail's own viewability callback says which of its cards are.
 */
export function useAdViewport() {
  const state = useRef({ top: 0, height: 0, active: true });
  const listeners = useRef(new Set<() => void>());
  const notify = useCallback(() => {
    for (const l of listeners.current) l();
  }, []);
  const value = useMemo<Viewport>(
    () => ({
      get top() {
        return state.current.top;
      },
      get height() {
        return state.current.height;
      },
      get active() {
        return state.current.active;
      },
      subscribe(l) {
        listeners.current.add(l);
        return () => {
          listeners.current.delete(l);
        };
      },
    }),
    [],
  );

  // Another screen on top, or the app in the background: nothing on this screen is being seen.
  const focused = useRef(true);
  const foreground = useRef(AppState.currentState !== "background");
  const setActive = useCallback(() => {
    const active = focused.current && foreground.current;
    if (active === state.current.active) return;
    state.current.active = active;
    notify();
  }, [notify]);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      setActive();
      return () => {
        focused.current = false;
        setActive();
      };
    }, [setActive]),
  );
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      foreground.current = s === "active";
      setActive();
    });
    return () => sub.remove();
  }, [setActive]);

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      state.current.top = e.nativeEvent.contentOffset.y;
      notify();
    },
    [notify],
  );
  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      state.current.height = e.nativeEvent.layout.height;
      notify();
    },
    [notify],
  );
  return { value, scrollProps: { onScroll, onLayout, scrollEventThrottle: 200 } };
}

export function AdViewportProvider({ value, children }: { value: Viewport; children: ReactNode }) {
  return <ViewportContext.Provider value={value}>{children}</ViewportContext.Provider>;
}

/**
 * Whether at least half of a block is on screen (or, for a block taller than the screen, it fills half the
 * screen). Put `onLayout` on a direct child of the ScrollView's content. Outside an AdViewportProvider the block
 * is taken to be on screen.
 */
export function useOnScreen(): { onLayout: (e: LayoutChangeEvent) => void; onScreen: boolean } {
  const vp = useContext(ViewportContext);
  const box = useRef<{ y: number; h: number } | null>(null);
  const [onScreen, setOnScreen] = useState(!vp);
  const check = useCallback(() => {
    if (!vp) return;
    const b = box.current;
    if (!vp.active || !b || b.h <= 0 || vp.height <= 0) {
      setOnScreen(false);
      return;
    }
    const shown = Math.min(b.y + b.h, vp.top + vp.height) - Math.max(b.y, vp.top);
    setOnScreen(shown / Math.min(b.h, vp.height) >= AD_VIEW_MIN_SHARE);
  }, [vp]);
  useEffect(() => vp?.subscribe(check), [vp, check]);
  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      box.current = { y: e.nativeEvent.layout.y, h: e.nativeEvent.layout.height };
      check();
    },
    [check],
  );
  return { onLayout, onScreen };
}

/** Tells the shared tracker which paid placements this slot shows now; clears them when it unmounts. */
export function useAdSlot(adIds: readonly (string | null | undefined)[]) {
  const slot = useId();
  const key = adIds.filter(Boolean).join(",");
  useEffect(() => {
    tracker.setSlot(slot, key ? key.split(",") : []);
  }, [slot, key]);
  useEffect(() => () => tracker.setSlot(slot, []), [slot]);
}

/**
 * For a horizontal FlashList / FlatList of cards inside the screen's ScrollView: spread `listProps` on the list
 * and `onLayout` on the block around it (a direct child of the ScrollView's content). A card's view counts when
 * the list says half of it is visible and half the block is on screen, for a second.
 */
export function useAdListViews<T extends { adId?: string | null }>(items: readonly T[]) {
  const { onLayout, onScreen } = useOnScreen();
  const [visible, setVisible] = useState<string[]>([]);
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken<T>[] }) => {
    setVisible(viewableItems.flatMap((v) => (v.isViewable && v.item?.adId ? [v.item.adId] : [])));
  }, []);
  useAdSlot(onScreen && items.some((i) => i.adId) ? visible : []);
  // Always the same config and callback: lists don't support changing them after the first render.
  return { onLayout, listProps: { viewabilityConfig: AD_VIEWABILITY_CONFIG, onViewableItemsChanged } };
}

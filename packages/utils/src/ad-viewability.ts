/**
 * When a paid placement (admin Marketing → Advertisements) counts as seen, the same on the website and in the apps:
 * at least half of the card on screen for at least a second, counted once per placement per half hour on this
 * device (the API also drops repeats, apps/api/src/lib/ad-events.ts). Nothing here measures every frame: the
 * caller reports what is on screen from the list's viewability callback (apps) or an IntersectionObserver (web),
 * and this keeps one timer per placement.
 */

/** At least this share of the card must be on screen. */
export const AD_VIEW_MIN_SHARE = 0.5;
/** …for at least this long. */
export const AD_VIEW_MIN_MS = 1_000;
/** A placement seen again within this time isn't sent again (matches the API's own window). */
export const AD_VIEW_REPEAT_MS = 30 * 60_000;

/** For FlatList / FlashList `viewabilityConfig`: an item is "viewable" once half of it is on screen. */
export const AD_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: AD_VIEW_MIN_SHARE * 100 } as const;

export interface AdViewTracker {
  /**
   * What is on screen now in one place (a list, a banner set, one card): the ad ids at least half visible there.
   * Replaces what this slot said before; pass an empty list when it scrolls away or unmounts.
   */
  setSlot(slot: string, adIds: Iterable<string | null | undefined>): void;
  /** Stops every pending timer (the screen went to the background, or the tracker is thrown away). */
  pauseAll(): void;
}

interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/** One tracker per screen or page; `onView` is called once per placement when it has been seen for long enough. */
export function createAdViewTracker(onView: (adId: string) => void, clock: Clock = realClock): AdViewTracker {
  const slots = new Map<string, Set<string>>();
  const timers = new Map<string, unknown>();
  const sentAt = new Map<string, number>();

  const onScreen = (adId: string) => {
    for (const ids of slots.values()) if (ids.has(adId)) return true;
    return false;
  };
  const recentlySent = (adId: string) => {
    const at = sentAt.get(adId);
    return at !== undefined && clock.now() - at < AD_VIEW_REPEAT_MS;
  };
  const stop = (adId: string) => {
    const h = timers.get(adId);
    if (h !== undefined) clock.clearTimeout(h);
    timers.delete(adId);
  };
  const start = (adId: string) => {
    if (timers.has(adId) || recentlySent(adId)) return;
    timers.set(
      adId,
      clock.setTimeout(() => {
        timers.delete(adId);
        if (!onScreen(adId) || recentlySent(adId)) return;
        sentAt.set(adId, clock.now());
        onView(adId);
      }, AD_VIEW_MIN_MS),
    );
  };

  return {
    setSlot(slot, adIds) {
      const next = new Set<string>();
      for (const id of adIds) if (id) next.add(id);
      const before = slots.get(slot) ?? new Set<string>();
      if (next.size) slots.set(slot, next);
      else slots.delete(slot);
      for (const id of before) if (!next.has(id) && !onScreen(id)) stop(id);
      for (const id of next) start(id);
    },
    pauseAll() {
      for (const id of [...timers.keys()]) stop(id);
      slots.clear();
    },
  };
}

import { describe, expect, it } from "vitest";
import { AD_VIEW_MIN_MS, AD_VIEW_REPEAT_MS, AD_VIEWABILITY_CONFIG, createAdViewTracker } from "./ad-viewability";

/** A hand-driven clock, so the 1-second rule is tested without waiting. */
function fakeClock() {
  let t = 0;
  let seq = 0;
  const pending = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimeout: (fn: () => void, ms: number) => {
      pending.set(++seq, { at: t + ms, fn });
      return seq;
    },
    clearTimeout: (h: unknown) => void pending.delete(h as number),
    advance(ms: number) {
      t += ms;
      for (const [id, p] of [...pending].sort((a, b) => a[1].at - b[1].at))
        if (p.at <= t) {
          pending.delete(id);
          p.fn();
        }
    },
    timers: () => pending.size,
  };
}

describe("ad view tracker", () => {
  it("lists count an item at half visible", () => {
    expect(AD_VIEWABILITY_CONFIG).toEqual({ itemVisiblePercentThreshold: 50 });
  });

  it("counts a placement once it has been on screen for a full second, and only once", () => {
    const clock = fakeClock();
    const seen: string[] = [];
    const tr = createAdViewTracker((id) => seen.push(id), clock);
    tr.setSlot("rail", ["a"]);
    clock.advance(AD_VIEW_MIN_MS - 1);
    expect(seen).toEqual([]);
    clock.advance(1);
    expect(seen).toEqual(["a"]);
    // Scrolled away and back: not sent again within the half hour.
    tr.setSlot("rail", []);
    tr.setSlot("rail", ["a"]);
    clock.advance(AD_VIEW_MIN_MS * 5);
    expect(seen).toEqual(["a"]);
    // After the half hour it may count again.
    clock.advance(AD_VIEW_REPEAT_MS);
    tr.setSlot("rail", []);
    tr.setSlot("rail", ["a"]);
    clock.advance(AD_VIEW_MIN_MS);
    expect(seen).toEqual(["a", "a"]);
  });

  it("a glance shorter than a second never counts", () => {
    const clock = fakeClock();
    const seen: string[] = [];
    const tr = createAdViewTracker((id) => seen.push(id), clock);
    for (let i = 0; i < 5; i++) {
      tr.setSlot("rail", ["a", null, undefined]);
      clock.advance(AD_VIEW_MIN_MS / 2);
      tr.setSlot("rail", []);
      clock.advance(AD_VIEW_MIN_MS);
    }
    expect(seen).toEqual([]);
    expect(clock.timers()).toBe(0);
  });

  it("the same ad in two places is one view; leaving one place keeps the timer while the other still shows it", () => {
    const clock = fakeClock();
    const seen: string[] = [];
    const tr = createAdViewTracker((id) => seen.push(id), clock);
    tr.setSlot("banner", ["a"]);
    clock.advance(400);
    tr.setSlot("rail", ["a", "b"]);
    tr.setSlot("banner", []);
    clock.advance(600);
    expect(seen).toEqual(["a"]);
    clock.advance(400);
    expect(seen).toEqual(["a", "b"]);
  });

  it("pauseAll stops pending timers (app in the background, tab hidden)", () => {
    const clock = fakeClock();
    const seen: string[] = [];
    const tr = createAdViewTracker((id) => seen.push(id), clock);
    tr.setSlot("rail", ["a"]);
    clock.advance(500);
    tr.pauseAll();
    clock.advance(AD_VIEW_MIN_MS * 2);
    expect(seen).toEqual([]);
  });
});

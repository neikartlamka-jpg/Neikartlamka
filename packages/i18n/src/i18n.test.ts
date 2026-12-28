import { appMissingKeys } from "./app";
import { customerApp } from "./messages/en-customer-app";
import { customerAppHi } from "./messages/hi-customer-app";
import { describe, expect, it } from "vitest";
import {
  CATALOGUES,
  LOCALES,
  createPrefsStore,
  createTranslator,
  en,
  formatMessage,
  missingKeys,
  orderStatusLabel,
  renditionFor,
  resolveLocale,
  slowNetwork,
} from "./index";
import { ORDER_STATUSES } from "@toumun/domain";

/** Real placeholders only: `{name}` or `{count, plural, …}` — not the words inside a plural branch. */
const placeholders = (s: string) =>
  [...new Set([...s.matchAll(/\{(\w+)\s*(?=[,}])/g)].map((m) => m[1]))].sort();

describe("formatMessage", () => {
  it("fills placeholders and keeps unknown ones visible", () => {
    expect(formatMessage("Pay {amount}", { amount: "₹340" })).toBe("Pay ₹340");
    expect(formatMessage("Hi {name}")).toBe("Hi {name}");
  });
  it("handles plurals with # and exact matches", () => {
    const m = "{count, plural, =0 {No items} one {# item} other {# items}}";
    expect(formatMessage(m, { count: 0 })).toBe("No items");
    expect(formatMessage(m, { count: 1 })).toBe("1 item");
    expect(formatMessage(m, { count: 1200 })).toBe("1,200 items");
  });
});

describe("catalogues", () => {
  it("fall back to English key by key", () => {
    expect(createTranslator("tcz")("nav.cart")).toBe(en["nav.cart"]);
    expect(createTranslator("hi")("nav.cart")).toBe("कार्ट");
  });
  it("Hindi covers every customer-facing key and uses the same placeholders as English", () => {
    expect(missingKeys("hi")).toEqual([]);
    for (const [k, v] of Object.entries(CATALOGUES.hi))
      expect(placeholders(v!), k).toEqual(placeholders(en[k as keyof typeof en]));
  });
  it("Hindi covers every customer-app key with the same placeholders", () => {
    expect(appMissingKeys("hi")).toEqual([]);
    for (const [k, v] of Object.entries(customerAppHi))
      expect(placeholders(v!), k).toEqual(placeholders(customerApp[k as keyof typeof customerApp]));
  });
  it("has no stray keys in any language", () => {
    for (const l of LOCALES)
      for (const k of Object.keys(CATALOGUES[l.code]))
        expect(k in en, `${l.code}: ${k}`).toBe(true);
  });
  it("labels every order status", () => {
    for (const s of ORDER_STATUSES) {
      expect(en[`orderStatus.${s}`], s).toBeTruthy();
      expect(orderStatusLabel("hi", s, "x")).not.toBe("x");
    }
    expect(orderStatusLabel("en", "delivered", "Delivered by Mary's Store")).toBe(
      "Delivered by Mary's Store",
    );
    expect(orderStatusLabel("hi", "new_code", "Server label")).toBe("Server label");
  });
});

describe("resolveLocale", () => {
  it("prefers a saved choice, then a ready browser language, then English", () => {
    expect(resolveLocale("hi", "en")).toBe("hi");
    expect(resolveLocale(null, "hi-IN,en;q=0.8")).toBe("hi");
    expect(resolveLocale(undefined, "pck,fr")).toBe("en");
    expect(resolveLocale("xx", null)).toBe("en");
  });
});

describe("data saver", () => {
  it("picks smaller renditions and caps at 400", () => {
    expect(renditionFor(800)).toBe(800);
    expect(renditionFor(800, true)).toBe(400);
    expect(renditionFor(1600, true)).toBe(400);
    expect(renditionFor(300, true)).toBe(200);
  });
  it("switches on for Save-Data and 2G", () => {
    expect(slowNetwork({ saveData: true })).toBe(true);
    expect(slowNetwork({ effectiveType: "2g" })).toBe(true);
    expect(slowNetwork({ effectiveType: "4g" })).toBe(false);
  });
});

describe("prefs store", () => {
  it("loads saved values, saves changes and follows the network until chosen", async () => {
    const mem = new Map<string, string>([["nk_lang", "hi"]]);
    const storage = {
      getItem: async (k: string) => mem.get(k) ?? null,
      setItem: async (k: string, v: string) => void mem.set(k, v),
      removeItem: async (k: string) => void mem.delete(k),
    };
    const store = createPrefsStore(storage, "en-IN");
    expect(store.getState().ready).toBe(false);
    await store.load();
    expect(store.getState()).toMatchObject({ ready: true, locale: "hi", dataSaverChoice: null });
    store.setSlowNetwork(true);
    expect(store.dataSaver()).toBe(true);
    await store.setDataSaver(false);
    expect(store.dataSaver()).toBe(false);
    expect(mem.get("nk_data_saver")).toBe("0");
    await store.setDataSaver(null);
    expect(mem.has("nk_data_saver")).toBe(false);
    await store.setLocale("en");
    expect(mem.get("nk_lang")).toBe("en");
  });
});

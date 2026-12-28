/**
 * The compare list, kept on this phone (AsyncStorage "nk.compare", the same key the website uses
 * in localStorage). Up to 4 products, all from one category — adding one from another category
 * asks before replacing the list.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { confirmAction, notify } from "./confirm";
import { tNow } from "./i18n";

export const COMPARE_MAX = 4;
const KEY = "nk.compare";

export type CompareEntry = {
  id: string;
  slug: string;
  title: string;
  imageKey: string | null;
  categoryPath: string | null;
  categoryName: string | null;
};

interface CompareApi {
  items: CompareEntry[];
  ready: boolean;
  has: (id: string) => boolean;
  /** Adds or removes the product, asking first when it would replace the list. */
  toggle: (item: CompareEntry) => void;
  remove: (id: string) => void;
  clear: () => void;
}

const CompareContext = createContext<CompareApi | null>(null);

async function read(): Promise<CompareEntry[]> {
  try {
    const v = JSON.parse((await AsyncStorage.getItem(KEY)) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as CompareEntry[]).filter((e) => e && typeof e.id === "string").slice(0, COMPARE_MAX) : [];
  } catch {
    return [];
  }
}

export function CompareProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CompareEntry[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    void read().then((v) => {
      if (!alive) return;
      setItems(v);
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    AsyncStorage.setItem(KEY, JSON.stringify(items)).catch(() => undefined);
  }, [items, ready]);

  const remove = useCallback((id: string) => setItems((ls) => ls.filter((e) => e.id !== id)), []);
  const clear = useCallback(() => setItems([]), []);

  const toggle = useCallback(
    (item: CompareEntry) => {
      if (items.some((e) => e.id === item.id)) {
        remove(item.id);
        return;
      }
      const first = items[0];
      const t = tNow();
      if (first && first.categoryPath && item.categoryPath && first.categoryPath !== item.categoryPath) {
        confirmAction({
          title: t("app.compare.newTitle"),
          message: t("app.compare.newMessage", {
            listCategory: first.categoryName ?? t("app.compare.otherCategory"),
            category: item.categoryName ?? t("app.compare.productFallback"),
          }),
          confirmText: t("app.compare.replace"),
          onConfirm: () => setItems([item]),
        });
        return;
      }
      if (items.length >= COMPARE_MAX) {
        notify(t("app.compare.fullTitle"), t("app.compare.fullMessage", { max: COMPARE_MAX }));
        return;
      }
      setItems((ls) => (ls.some((e) => e.id === item.id) ? ls : [...ls, item]));
    },
    [items, remove],
  );

  const value = useMemo<CompareApi>(
    () => ({ items, ready, has: (id) => items.some((e) => e.id === id), toggle, remove, clear }),
    [items, ready, toggle, remove, clear],
  );

  return <CompareContext.Provider value={value}>{children}</CompareContext.Provider>;
}

export function useCompare(): CompareApi {
  const ctx = useContext(CompareContext);
  if (!ctx) throw new Error("useCompare must be used inside <CompareProvider>");
  return ctx;
}

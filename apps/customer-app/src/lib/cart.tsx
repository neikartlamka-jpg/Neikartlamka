import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Quote } from "@toumun/contracts";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export interface CartLine {
  variantId: string;
  productSlug: string;
  title: string;
  variantLabel: string | null;
  imageKey: string | null;
  pricePaise: number;
  mrpPaise: number;
  storeName: string;
  storeSlug: string;
  maxQty: number;
  qty: number;
}

interface CartApi {
  lines: CartLine[];
  ready: boolean;
  count: number;
  qtyOf: (variantId: string) => number;
  add: (line: Omit<CartLine, "qty">, qty?: number) => void;
  setQty: (variantId: string, qty: number) => void;
  remove: (variantId: string) => void;
  clear: () => void;
}

const CartContext = createContext<CartApi | null>(null);
const KEY = "tb_cart_v1";
const MAX_PER_LINE = 10;

const clamp = (l: Pick<CartLine, "maxQty">, q: number) => Math.max(0, Math.min(q, l.maxQty, MAX_PER_LINE));

/**
 * Cart kept on the device under AsyncStorage. Prices shown here are display-only —
 * checkout.quote on the server is the source of truth for everything the customer pays.
 */
export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(KEY);
        if (alive) setLines(raw ? (JSON.parse(raw) as CartLine[]) : []);
      } catch {
        if (alive) setLines([]);
      } finally {
        if (alive) setReady(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    AsyncStorage.setItem(KEY, JSON.stringify(lines)).catch(() => undefined);
  }, [lines, ready]);

  const api: CartApi = {
    lines,
    ready,
    count: lines.reduce((n, l) => n + l.qty, 0),
    qtyOf: (id) => lines.find((l) => l.variantId === id)?.qty ?? 0,
    add: (line, qty = 1) =>
      setLines((ls) => {
        const found = ls.find((l) => l.variantId === line.variantId);
        return found ? ls.map((l) => (l === found ? { ...l, ...line, qty: clamp(line, l.qty + qty) } : l)) : [...ls, { ...line, qty: clamp(line, qty) }];
      }),
    setQty: (id, qty) => setLines((ls) => ls.flatMap((l) => (l.variantId !== id ? [l] : clamp(l, qty) === 0 ? [] : [{ ...l, qty: clamp(l, qty) }]))),
    remove: (id) => setLines((ls) => ls.filter((l) => l.variantId !== id)),
    clear: () => setLines([]),
  };

  return <CartContext value={api}>{children}</CartContext>;
}

export function useCart(): CartApi {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart outside CartProvider");
  return ctx;
}

/** Applies what the server found: drops lines that can't be sold, lowers quantities to what's in stock. */
export function fixCart(cart: CartApi, quote: Quote) {
  for (const s of quote.stores) {
    for (const l of s.lines) {
      if (!l.problem) continue;
      if (l.available <= 0 || l.problem === "No longer sold") cart.remove(l.variantId);
      else cart.setQty(l.variantId, Math.min(l.available, l.qty));
    }
  }
}

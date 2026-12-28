"use client";

import { createContext, use, useSyncExternalStore, type ReactNode } from "react";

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

/**
 * Guest cart kept on the device. It merges into the server cart at sign-in,
 * and the server re-prices everything at checkout — prices here are display only.
 */
// Device-local store, read with useSyncExternalStore (also syncs across tabs).
const listeners = new Set<() => void>();
let snapshot: CartLine[] | null = null;
const EMPTY: CartLine[] = [];

function read(): CartLine[] {
  if (snapshot) return snapshot;
  try {
    snapshot = JSON.parse(localStorage.getItem(KEY) ?? "[]") as CartLine[];
  } catch {
    snapshot = [];
  }
  return snapshot;
}
function write(next: CartLine[]) {
  snapshot = next;
  localStorage.setItem(KEY, JSON.stringify(next));
  listeners.forEach((l) => l());
}
function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      snapshot = null;
      cb();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}
const noop = () => () => {};

/**
 * Guest cart kept on the device. It merges into the server cart at sign-in,
 * and the server re-prices everything at checkout — prices here are display only.
 */
export function CartProvider({ children }: { children: ReactNode }) {
  const lines = useSyncExternalStore(subscribe, read, () => EMPTY);
  const ready = useSyncExternalStore(noop, () => true, () => false);
  const setLines = (fn: (ls: CartLine[]) => CartLine[]) => write(fn(read()));

  const clamp = (l: Pick<CartLine, "maxQty">, q: number) => Math.max(0, Math.min(q, l.maxQty, MAX_PER_LINE));

  const api: CartApi = {
    lines,
    ready,
    count: lines.reduce((n, l) => n + l.qty, 0),
    qtyOf: (id) => lines.find((l) => l.variantId === id)?.qty ?? 0,
    add: (line, qty = 1) =>
      setLines((ls) => {
        const found = ls.find((l) => l.variantId === line.variantId);
        if (found) return ls.map((l) => (l === found ? { ...l, ...line, qty: clamp(line, l.qty + qty) } : l));
        return [...ls, { ...line, qty: clamp(line, qty) }];
      }),
    setQty: (id, qty) =>
      setLines((ls) => ls.flatMap((l) => (l.variantId !== id ? [l] : clamp(l, qty) === 0 ? [] : [{ ...l, qty: clamp(l, qty) }]))),
    remove: (id) => setLines((ls) => ls.filter((l) => l.variantId !== id)),
    clear: () => setLines(() => []),
  };

  return <CartContext value={api}>{children}</CartContext>;
}

export function useCart(): CartApi {
  const ctx = use(CartContext);
  if (!ctx) throw new Error("useCart outside CartProvider");
  return ctx;
}

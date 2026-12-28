import type { Quote } from "@toumun/contracts";
import { useEffect, useState } from "react";
import { useApi } from "./api";
import { deviceId } from "./client-id";
import { errorMessage } from "./errors";
import { tNow } from "./i18n";

export interface QuoteInput {
  lines: { variantId: string; qty: number }[];
  couponCode?: string;
  paymentMethod: "online" | "cod";
  addressId?: string;
  point?: { lng: number; lat: number };
}

/**
 * Server price for the cart, refreshed (debounced) whenever the input changes.
 * Keeps showing the last quote while a new one loads, so totals don't flicker.
 */
export function useQuote(input: QuoteInput | null): { quote: Quote | null; loading: boolean; error: string | null } {
  const api = useApi();
  const key = input && input.lines.length ? JSON.stringify(input) : "";
  const [state, setState] = useState<{ key: string; quote: Quote | null; error: string | null }>({ key: "", quote: null, error: null });

  useEffect(() => {
    if (!key) return;
    let alive = true;
    const t = setTimeout(() => {
      deviceId()
        .catch(() => undefined)
        .then((id) => api.checkout.quote({ ...(JSON.parse(key) as QuoteInput), deviceId: id }))
        .then(
        (quote) => alive && setState({ key, quote, error: null }),
        (e: unknown) => alive && setState((s) => ({ key, quote: s.quote, error: errorMessage(e, tNow()("app.cart.pricesError")) })),
      );
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [key, api]);

  return { quote: state.quote, loading: key !== "" && state.key !== key, error: state.key === key ? state.error : null };
}

"use client";

import { useEffect, useState } from "react";
import type { Quote } from "@toumun/contracts";
import { useT } from "@toumun/i18n/react";
import { clientApi, errorMessageFor } from "@/lib/client-api";
import { deviceId } from "@/lib/device-id";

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
export function useQuote(input: QuoteInput | null) {
  const t = useT();
  const key = input && input.lines.length ? JSON.stringify(input) : "";
  const [state, setState] = useState<{ key: string; quote: Quote | null; error: unknown }>({
    key: "",
    quote: null,
    error: null,
  });

  useEffect(() => {
    if (!key) return;
    let alive = true;
    const t = setTimeout(() => {
      clientApi.checkout.quote({ ...(JSON.parse(key) as QuoteInput), deviceId: deviceId() }).then(
        (quote) => alive && setState({ key, quote, error: null }),
        (e: unknown) =>
          alive &&
          setState((s) => ({
            key,
            quote: s.quote,
            error: e ?? new Error(),
          })),
      );
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [key]);

  return {
    quote: state.quote,
    loading: key !== "" && state.key !== key,
    // Worded at render, so the message follows the chosen language.
    error:
      state.key === key && state.error != null
        ? errorMessageFor(t)(state.error, t("web.cart.quoteError"))
        : null,
  };
}

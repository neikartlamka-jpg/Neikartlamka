"use client";

import { usePathname } from "next/navigation";

/**
 * Checkout is enclosed (Baymard): no marketing header, footer, tab bar or floating bars.
 * The checkout page renders its own slim header with the wordmark, "Secure checkout" and help.
 */
export const isFocused = (path: string) => path.startsWith("/checkout");

export function SiteChrome({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return isFocused(path) ? null : children;
}

import { ViewTransition } from "react";

/**
 * Wraps a page's content so Link navigations cross-fade (150 ms out, 220 ms in). Links tagged
 * `nav-forward` / `nav-back` (card → product, orders → order) add a 12 px slide. The header, tab
 * bar and cart bar have their own view-transition names, so they stay still. Goes in each page.tsx,
 * not the layout: layouts persist, so enter and exit never fire there.
 */
export function PageTransition({ children }: { children: React.ReactNode }) {
  return (
    <ViewTransition
      enter={{ "nav-forward": "nav-forward", "nav-back": "nav-back", default: "page-fade" }}
      exit={{ "nav-forward": "nav-forward", "nav-back": "nav-back", default: "page-fade" }}
      default="none"
    >
      {children}
    </ViewTransition>
  );
}

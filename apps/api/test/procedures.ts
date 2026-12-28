import { router } from "../src/router";

/** Every procedure path in the live router ("seller.orderAction", …), so tests cover new ones without being edited. */
export function procedurePaths(node: unknown = router, prefix: string[] = []): string[] {
  if (!node || typeof node !== "object") return [];
  if ("~orpc" in node) return [prefix.join(".")];
  return Object.entries(node).flatMap(([key, child]) => procedurePaths(child, [...prefix, key]));
}

/** "seller.orderAction" → "seller/orderAction" (nested routers become deeper URLs). */
export const urlOf = (path: string) => path.split(".").join("/");

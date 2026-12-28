import { useWindowDimensions } from "react-native";

/** Tablets at the counter (≥ 768 dp wide): navigation rail on the left and list + detail side by side. */
export const WIDE_MIN = 768;

/** Width of the left navigation rail on tablets. */
export const RAIL_WIDTH = 88;

export function useIsWide(): boolean {
  return useWindowDimensions().width >= WIDE_MIN;
}

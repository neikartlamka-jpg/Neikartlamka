import { gutter, s } from "@toumun/ui-native";
import { useWindowDimensions, type ViewStyle } from "react-native";

/** Tablets and big foldables (≥ 768 dp wide): navigation rail on the left and list + detail side by side. */
export const WIDE_MIN = 768;

/** Width of the left navigation rail on tablets. */
export const RAIL_WIDTH = 88;

export function useIsWide(): boolean {
  return useWindowDimensions().width >= WIDE_MIN;
}

/**
 * Product grid sizing: 2 columns on phones, 3 on small tablets, 4 from 1024 dp.
 * `contentWidth` is the width the list actually gets (less than the window when a rail is showing).
 */
export function useProductGrid(railWidth = 0) {
  const { width } = useWindowDimensions();
  const content = width - (width >= WIDE_MIN ? railWidth : 0);
  const cols = width >= 1024 ? 4 : width >= WIDE_MIN ? 3 : 2;
  const gap = s(3);
  const colWidth = Math.floor((content - gutter * 2 - gap * (cols - 1)) / cols);
  const cellStyle = (index: number): ViewStyle => {
    const col = index % cols;
    return {
      marginLeft: col === 0 ? gutter : gap / 2,
      marginRight: col === cols - 1 ? gutter : gap / 2,
      marginBottom: s(3),
    };
  };
  return { cols, colWidth, cellStyle };
}

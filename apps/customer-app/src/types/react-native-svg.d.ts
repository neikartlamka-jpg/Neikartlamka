import "react-native-svg";

declare module "react-native-svg" {
  interface SvgProps {
    /** phosphor-react-native sets this on every icon's <Svg>; react-native-svg's own types don't declare it. */
    className?: string;
  }
}

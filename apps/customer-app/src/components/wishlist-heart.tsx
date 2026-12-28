import { color, haptic } from "@toumun/ui-native";
import { Heart } from "phosphor-react-native/src/icons/Heart";
import { Pressable } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useWishlist } from "../lib/wishlist";
import { useAppT as useT } from "@toumun/i18n/app";

/**
 * Save-for-later heart. Fills with a 160 ms scale 1 → 1.12 → 1 (phase1plan.md motion rules), no particles.
 * `variant="overlay"` sits on a product photo with a white disc behind it.
 */
export function WishlistHeart({
  productId,
  title,
  returnTo,
  variant = "overlay",
  size = 20,
}: {
  productId: string;
  title: string;
  returnTo: string;
  variant?: "overlay" | "plain";
  size?: number;
}) {
  const t = useT();
  const wishlist = useWishlist();
  const saved = wishlist.has(productId);
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={saved ? t("app.wishlist.removeItem", { title }) : t("app.wishlist.saveItem", { title })}
      accessibilityState={{ selected: saved }}
      hitSlop={8}
      onPress={() => {
        const willSave = !saved;
        if (!wishlist.toggle(productId, returnTo)) return;
        haptic.select();
        if (willSave && !reduced)
          scale.set(
            withSequence(withTiming(1.12, { duration: 80 }), withTiming(1, { duration: 80 })),
          );
      }}
      style={
        variant === "overlay"
          ? {
              width: 32,
              height: 32,
              borderRadius: 16,
              backgroundColor: color.surface,
              alignItems: "center",
              justifyContent: "center",
            }
          : { padding: 4 }
      }
    >
      <Animated.View style={style}>
        <Heart
          size={size}
          weight={saved ? "fill" : "regular"}
          color={saved ? color.danger : color.ink2}
        />
      </Animated.View>
    </Pressable>
  );
}

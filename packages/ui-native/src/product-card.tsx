import { Image } from "expo-image";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Star } from "phosphor-react-native/src/icons/Star";
import { Price } from "./price";
import { Text } from "./text";
import { color, radius } from "./theme";

export interface ProductCardData {
  title: string;
  storeName: string;
  imageUri: string | null;
  /** BlurHash of the photo (from the API), drawn while it loads. */
  blurhash?: string | null;
  pricePaise: number;
  mrpPaise: number;
  ratingAvg: number;
  ratingCount: number;
  /** A paid advert (it has an ad id): always labelled, for sighted and screen-reader users alike. */
  isSponsored?: boolean;
  /** The "Sponsored" label in the app's language. */
  sponsoredLabel?: string;
  inStock?: boolean;
  /** Used/second-hand listing: labelled on the card and never shown with a struck-through MRP. */
  isSecondHand?: boolean;
}

/**
 * Vertical product tile for grids and horizontal rails. `accessory` sits on the photo's top-right corner
 * (the customer app puts the wishlist heart there); it is its own touch target.
 */
export function ProductCard({
  data,
  width = 156,
  onPress,
  accessory,
}: {
  data: ProductCardData;
  width?: number;
  onPress: () => void;
  accessory?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${data.isSponsored ? `${data.sponsoredLabel ?? "Sponsored"}, ` : ""}${data.title}${data.isSecondHand ? ", second hand" : ""}, by ${data.storeName}${data.inStock === false ? ", out of stock" : ""}`}
      onPress={onPress}
      style={({ pressed }) => [styles.card, { width }, pressed ? styles.pressed : null]}
    >
      <View style={styles.imageWrap}>
        {data.imageUri ? (
          <Image
            source={{ uri: data.imageUri }}
            placeholder={data.blurhash ? { blurhash: data.blurhash } : undefined}
            placeholderContentFit="cover"
            transition={data.blurhash ? 150 : 0}
            style={styles.image}
            contentFit="cover"
          />
        ) : (
          <View style={styles.image} />
        )}
        {data.isSponsored || data.isSecondHand ? (
          <View style={styles.tags}>
            {data.isSponsored ? (
              <View style={styles.tag}>
                <Text variant="caption" tone="ink2">
                  {data.sponsoredLabel ?? "Sponsored"}
                </Text>
              </View>
            ) : null}
            {data.isSecondHand ? (
              <View style={styles.tag}>
                <Text variant="caption" tone="ink">
                  Second hand
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
        {data.inStock === false ? (
          <View style={styles.outOfStock}>
            <Text variant="label" tone="white">
              Out of stock
            </Text>
          </View>
        ) : null}
        {accessory ? <View style={styles.accessory}>{accessory}</View> : null}
      </View>
      <Text variant="bodySm" numberOfLines={2} style={styles.title}>
        {data.title}
      </Text>
      <Text variant="caption" tone="ink3" numberOfLines={1}>
        {data.storeName}
      </Text>
      <Price
        pricePaise={data.pricePaise}
        mrpPaise={data.isSecondHand ? data.pricePaise : data.mrpPaise}
        size="sm"
      />
      {data.ratingCount > 0 ? (
        <View style={styles.ratingRow}>
          <Star size={12} color={color.warning} weight="fill" />
          <Text
            variant="caption"
            tone="ink2"
          >{`${data.ratingAvg.toFixed(1)} (${data.ratingCount})`}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: 4 },
  pressed: { opacity: 0.85 },
  imageWrap: {
    aspectRatio: 1,
    borderRadius: radius.sm,
    overflow: "hidden",
    backgroundColor: color.sunken,
    marginBottom: 4,
  },
  image: { width: "100%", height: "100%" },
  accessory: { position: "absolute", top: 4, right: 4 },
  tags: {
    position: "absolute",
    left: 6,
    top: 6,
    right: 40,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
  },
  tag: {
    backgroundColor: color.surface,
    borderRadius: radius.xs,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  outOfStock: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(22,26,24,0.55)",
    alignItems: "center",
    justifyContent: "center",
  },
  title: { minHeight: 36 },
  ratingRow: { flexDirection: "row", alignItems: "center", gap: 4 },
});

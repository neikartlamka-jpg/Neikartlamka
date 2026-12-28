import { Image } from "expo-image";
import { Pressable, StyleSheet, View } from "react-native";
import { Clock } from "phosphor-react-native/src/icons/Clock";
import { Star } from "phosphor-react-native/src/icons/Star";
import { Text } from "./text";
import { color, radius } from "./theme";

export interface ShopCardData {
  name: string;
  tagline: string | null;
  locality: string;
  imageUri: string | null;
  /** The shop's square logo, if any. */
  logoUri?: string | null;
  ratingAvg: number;
  ratingCount: number;
  etaShort: string;
  isOpen: boolean;
  /** A paid "Featured shop" advert: always labelled. */
  isSponsored?: boolean;
  /** The "Sponsored" label in the app's language. */
  sponsoredLabel?: string;
}

/** Shop tile for "shops near you" rails and the shop directory. */
export function ShopCard({ data, onPress, width }: { data: ShopCardData; onPress: () => void; width?: number }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${data.isSponsored ? `${data.sponsoredLabel ?? "Sponsored"}, ` : ""}${data.name}, ${data.locality}${data.isOpen ? "" : ", closed now"}`}
      onPress={onPress}
      style={({ pressed }) => [styles.card, width ? { width } : null, pressed ? styles.pressed : null]}
    >
      <View style={styles.imageWrap}>
        {data.imageUri ? <Image source={{ uri: data.imageUri }} style={styles.image} contentFit="cover" /> : <View style={styles.image} />}
        {data.isSponsored ? (
          <View style={styles.sponsoredTag}>
            <Text variant="caption" tone="ink2">
              {data.sponsoredLabel ?? "Sponsored"}
            </Text>
          </View>
        ) : null}
        {!data.isOpen ? (
          <View style={styles.closedTag}>
            <Text variant="caption" tone="white">
              Closed now
            </Text>
          </View>
        ) : null}
      </View>
      <View style={styles.nameRow}>
        {data.logoUri ? <Image source={{ uri: data.logoUri }} style={styles.logo} contentFit="cover" accessibilityIgnoresInvertColors /> : null}
        <Text variant="label" numberOfLines={1} style={styles.name}>
          {data.name}
        </Text>
      </View>
      <Text variant="caption" tone="ink3" numberOfLines={1}>
        {data.tagline ?? data.locality}
      </Text>
      <View style={styles.row}>
        {data.ratingCount > 0 ? (
          <View style={styles.inline}>
            <Star size={12} color={color.warning} weight="fill" />
            <Text variant="caption" tone="ink2">
              {data.ratingAvg.toFixed(1)}
            </Text>
          </View>
        ) : null}
        <View style={styles.inline}>
          <Clock size={12} color={color.ink3} />
          <Text variant="caption" tone="ink3" numberOfLines={1}>
            {data.etaShort}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: 4 },
  pressed: { opacity: 0.85 },
  imageWrap: { aspectRatio: 16 / 9, borderRadius: radius.sm, overflow: "hidden", backgroundColor: color.sunken, marginBottom: 4 },
  image: { width: "100%", height: "100%" },
  closedTag: { position: "absolute", left: 6, bottom: 6, backgroundColor: "rgba(22,26,24,0.75)", borderRadius: radius.xs, paddingHorizontal: 6, paddingVertical: 2 },
  sponsoredTag: { position: "absolute", left: 6, top: 6, backgroundColor: color.surface, borderRadius: radius.xs, paddingHorizontal: 6, paddingVertical: 2 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 2 },
  inline: { flexDirection: "row", alignItems: "center", gap: 3 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { flexShrink: 1 },
  logo: { width: 20, height: 20, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: color.line, backgroundColor: color.sunken },
});

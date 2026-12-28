import { Button, Text, color, gutter, radius, s } from "@toumun/ui-native";
import { Image } from "expo-image";
import { router } from "expo-router";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { COMPARE_MAX, useCompare } from "../lib/compare";
import { mediaUrl } from "../lib/media";
import { useAppT as useT } from "@toumun/i18n/app";

/** Sticks to the bottom of the screen while the compare list has something in it. */
export function CompareBar() {
  const t = useT();
  const compare = useCompare();
  const insets = useSafeAreaInsets();
  const n = compare.items.length;
  if (n === 0) return null;

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: s(3),
        paddingHorizontal: gutter,
        paddingTop: s(3),
        paddingBottom: Math.max(insets.bottom, s(3)),
        backgroundColor: color.surface,
        borderTopWidth: 1,
        borderTopColor: color.line,
      }}
    >
      <View style={{ flexDirection: "row", gap: 6 }}>
        {compare.items.map((e) => (
          <View key={e.id} style={{ width: 36, height: 36, borderRadius: radius.xs, overflow: "hidden", backgroundColor: color.sunken, borderWidth: 1, borderColor: color.line }}>
            {e.imageKey ? (
              <Image source={{ uri: mediaUrl(e.imageKey, 200) ?? undefined }} style={{ width: "100%", height: "100%" }} contentFit="cover" accessibilityLabel={e.title} />
            ) : null}
          </View>
        ))}
      </View>
      <View style={{ flex: 1 }}>
        <Text variant="caption" tone="ink3" numberOfLines={1}>
          {n < 2 ? t("app.compare.addOneMore") : t("app.compare.selected", { count: n, max: COMPARE_MAX })}
        </Text>
        <Text variant="caption" tone="ink2" onPress={compare.clear} accessibilityRole="button" style={{ textDecorationLine: "underline" }}>
          {t("app.compare.clear")}
        </Text>
      </View>
      <Button title={t("app.compare.button", { count: n })} size="sm" disabled={n < 2} onPress={() => router.push("/compare")} />
    </View>
  );
}

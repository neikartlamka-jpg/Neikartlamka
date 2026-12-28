import { useAppT as useT } from "@toumun/i18n/app";
import { Text, color, gutter, s } from "@toumun/ui-native";
import { CaretDown } from "phosphor-react-native/src/icons/CaretDown";
import { MapPin } from "phosphor-react-native/src/icons/MapPin";
import { Pressable, View } from "react-native";
import { usePlace } from "../lib/place";

/**
 * "Deliver to New Lamka · 795006": the website's header chip, as a full-width strip at the top of Home,
 * category and search. Opens the locality picker.
 */
export function LocalityChip({ inset = gutter }: { inset?: number }) {
  const t = useT();
  const { place, openPicker } = usePlace();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("app.place.deliverToLabel", { place: place.label, pincode: place.pincode })}
      accessibilityHint={t("app.place.chipHint")}
      onPress={openPicker}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: s(2),
        minHeight: 44,
        paddingHorizontal: inset,
        paddingVertical: s(2),
        backgroundColor: pressed ? color.sunken : color.navySubtle,
        borderBottomWidth: 1,
        borderBottomColor: color.line,
      })}
    >
      <MapPin size={18} color={color.navy} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="bodySm" numberOfLines={1}>
          {t("app.place.deliverTo")}{" "}
          <Text variant="bodySm" weight="semibold">
            {place.label}
          </Text>
          <Text variant="bodySm" tabular>
            {` · ${place.pincode}`}
          </Text>
        </Text>
      </View>
      <CaretDown size={14} color={color.ink3} />
    </Pressable>
  );
}

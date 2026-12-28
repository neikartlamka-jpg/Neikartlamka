import { Text, color, s } from "@toumun/ui-native";
import { CloudSlash } from "phosphor-react-native/src/icons/CloudSlash";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useOnline } from "../lib/offline";
import { useAppT as useT } from "@toumun/i18n/app";

/** Quiet bar shown while the phone has no connection and the screen shows what was saved on it. */
export function OfflineBanner({ message, style }: { message?: string; style?: StyleProp<ViewStyle> }) {
  const t = useT();
  const online = useOnline();
  if (online) return null;
  return (
    <View
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      style={[{ flexDirection: "row", alignItems: "center", gap: s(2), paddingHorizontal: s(3), paddingVertical: s(2), backgroundColor: color.sunken, borderRadius: 8 }, style]}
    >
      <CloudSlash size={18} color={color.ink2} />
      <Text variant="bodySm" tone="ink2" style={{ flex: 1 }}>
        {message ?? t("app.offline.default")}
      </Text>
    </View>
  );
}

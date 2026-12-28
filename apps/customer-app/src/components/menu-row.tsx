import { useAppT as useT } from "@toumun/i18n/app";
import { Badge, Text, color, s } from "@toumun/ui-native";
import { CaretRight } from "phosphor-react-native/src/icons/CaretRight";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

/** One tappable row in the account menu. */
export function MenuRow({ icon, title, caption, count, onPress, last }: { icon: ReactNode; title: string; caption?: string; count?: number; onPress: () => void; last?: boolean }) {
  const t = useT();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={count ? t("app.account.menuUnreadA11y", { title, count }) : title}
      style={({ pressed }) => [
        { flexDirection: "row", alignItems: "center", gap: s(3), paddingVertical: s(3), paddingHorizontal: s(3), minHeight: 48 },
        last ? null : { borderBottomWidth: 1, borderBottomColor: color.line },
        pressed ? { backgroundColor: color.sunken } : null,
      ]}
    >
      {icon}
      <View style={{ flex: 1 }}>
        <Text variant="body">{title}</Text>
        {caption ? (
          <Text variant="caption" tone="ink3">
            {caption}
          </Text>
        ) : null}
      </View>
      {count && count > 0 ? <Badge tone="danger">{count > 99 ? "99+" : String(count)}</Badge> : null}
      <CaretRight size={18} color={color.ink3} />
    </Pressable>
  );
}

/** A white rounded group that holds MenuRows. */
export function MenuGroup({ children }: { children: ReactNode }) {
  return <View style={{ backgroundColor: color.surface, borderWidth: 1, borderColor: color.line, borderRadius: 12, overflow: "hidden" }}>{children}</View>;
}

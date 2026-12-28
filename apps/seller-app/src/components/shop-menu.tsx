import type { ComponentType } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useRouter, type Href } from "expo-router";
import { CaretRight } from "phosphor-react-native/src/icons/CaretRight";
import { ChartBar } from "phosphor-react-native/src/icons/ChartBar";
import { FileText } from "phosphor-react-native/src/icons/FileText";
import { Lifebuoy } from "phosphor-react-native/src/icons/Lifebuoy";
import { Scales } from "phosphor-react-native/src/icons/Scales";
import { Stack } from "phosphor-react-native/src/icons/Stack";
import { Star } from "phosphor-react-native/src/icons/Star";
import { Tag } from "phosphor-react-native/src/icons/Tag";
import type { SellerPermission } from "@toumun/contracts";
import { Badge, Card, Divider, Text, color, s } from "@toumun/ui-native";
import { ts } from "@toumun/i18n/seller";

type Item = {
  title: string;
  note: string;
  href: Href;
  /** Null: every shop member. */
  needs: SellerPermission | null;
  Icon: ComponentType<{ size?: number; color?: string }>;
  /** Which waiting count to show on the row. */
  badge?: "disputes";
};

const ITEMS: Item[] = [
  {
    title: ts("seller.nav.stock"),
    note: ts("seller.nav.stockNoteApp"),
    href: "/stock",
    needs: "catalog",
    Icon: Stack,
  },
  {
    title: ts("seller.nav.reviews"),
    note: ts("seller.nav.reviewsNoteApp"),
    href: "/reviews",
    needs: "catalog",
    Icon: Star,
  },
  {
    title: ts("seller.nav.offers"),
    note: ts("seller.nav.offersNoteApp"),
    href: "/promotions",
    needs: "catalog",
    Icon: Tag,
  },
  {
    title: ts("seller.nav.reports"),
    note: ts("seller.nav.reportsNoteApp"),
    href: "/reports",
    needs: "reports",
    Icon: ChartBar,
  },
  {
    title: ts("seller.nav.statements"),
    note: ts("seller.nav.statementsNoteApp"),
    href: "/statements",
    needs: "payouts",
    Icon: FileText,
  },
  {
    title: ts("seller.nav.disputes"),
    note: ts("seller.nav.disputesNoteApp"),
    href: "/disputes",
    // Members without order access still see their own questions there.
    needs: null,
    Icon: Scales,
    badge: "disputes",
  },
  {
    title: ts("seller.nav.help"),
    note: ts("seller.nav.helpNoteApp"),
    href: "/help",
    needs: null,
    Icon: Lifebuoy,
  },
];

/** The "More" list on Account: the shop tools this member's role can open (packages/contracts/src/staff.ts). */
export function ShopMenu({
  can,
  waiting = {},
}: {
  can: (p: SellerPermission) => boolean;
  /** Counts waiting for this member, e.g. disputes that need the shop's reply. */
  waiting?: Partial<Record<NonNullable<Item["badge"]>, number>>;
}) {
  const router = useRouter();
  const items = ITEMS.filter((i) => i.needs === null || can(i.needs));
  return (
    <Card style={styles.card}>
      {items.map((item, i) => {
        const count = item.badge ? (waiting[item.badge] ?? 0) : 0;
        return (
          <View key={item.title}>
            {i > 0 ? <Divider /> : null}
            <Pressable
              onPress={() => router.push(item.href)}
              accessibilityRole="button"
              accessibilityLabel={
                count > 0
                  ? ts("seller.nav.itemA11yWaiting", { title: item.title, note: item.note, count })
                  : ts("seller.nav.itemA11y", { title: item.title, note: item.note })
              }
              style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
            >
              <item.Icon size={22} color={color.navy} />
              <View style={styles.flex}>
                <Text variant="label">{item.title}</Text>
                <Text variant="caption" tone="ink3">
                  {item.note}
                </Text>
              </View>
              {count > 0 ? <Badge tone="navy">{String(count)}</Badge> : null}
              <CaretRight size={16} color={color.ink3} />
            </Pressable>
          </View>
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { paddingVertical: s(1) },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56 },
  flex: { flex: 1 },
  pressed: { opacity: 0.6 },
});

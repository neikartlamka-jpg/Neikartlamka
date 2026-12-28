import type { ProductCard as Card } from "@toumun/contracts";
import { useAppT as useT } from "@toumun/i18n/app";
import { ProductCard, SectionTitle, Text, gutter, s } from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { router } from "expo-router";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { resolveHref } from "../lib/links";
import { toCardData } from "../lib/card";
import { WishlistHeart } from "./wishlist-heart";

/** A titled horizontal row of product cards, used by the home sections and "Recently viewed". */
export function ProductRail({
  title,
  items,
  href,
  action,
}: {
  title: string;
  items: Card[];
  href?: string;
  action?: ReactNode;
}) {
  const t = useT();
  if (!items.length) return null;
  return (
    <View style={{ gap: s(3) }}>
      <SectionTitle
        title={title}
        action={
          action ??
          (href ? (
            <Pressable
              onPress={() => router.push(resolveHref(href))}
              accessibilityRole="link"
              hitSlop={8}
            >
              <Text variant="label" tone="ink2">
                {t("app.home.seeAll")}
              </Text>
            </Pressable>
          ) : undefined)
        }
      />
      <FlashList
        horizontal
        showsHorizontalScrollIndicator={false}
        data={items}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ paddingHorizontal: gutter, gap: s(4) }}
        renderItem={({ item }) => (
          <ProductCard
            data={toCardData(item)}
            onPress={() => router.push(`/product/${item.slug}`)}
            accessory={
              <WishlistHeart
                productId={item.id}
                title={item.title}
                returnTo={`/product/${item.slug}`}
              />
            }
          />
        )}
      />
    </View>
  );
}

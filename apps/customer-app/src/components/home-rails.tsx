import type { ProductCard as Card, StoreCard } from "@toumun/contracts";
import { useAppT as useT } from "@toumun/i18n/app";
import { ProductCard, SectionTitle, ShopCard, Text, gutter, s } from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { router } from "expo-router";
import { Pressable, View } from "react-native";
import { adClicked, useAdListViews } from "../lib/ads";
import { toCardData } from "../lib/card";
import { resolveHref } from "../lib/links";
import { mediaUrl } from "../lib/media";
import { WishlistHeart } from "./wishlist-heart";

/*
 * Home rails that can carry paid placements (sponsored products in the first section, a featured shop in "Shops
 * near you"). Each is a direct child of the home ScrollView, so lib/ads.tsx can tell whether it is on screen; the
 * list's viewability callback says which cards are. Opening a paid card counts a click without waiting.
 */

export function HomeProductSection({
  section,
}: {
  section: { key: string; title: string; href: string; products: Card[] };
}) {
  const t = useT();
  const ads = useAdListViews(section.products);
  return (
    <View style={{ gap: s(3) }} onLayout={ads.onLayout}>
      <SectionTitle
        title={section.title}
        action={
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={t("app.home.seeAllSection", { title: section.title })}
            onPress={() => router.push(resolveHref(section.href))}
          >
            <Text variant="label" tone="ink2">
              {t("app.home.seeAll")}
            </Text>
          </Pressable>
        }
      />
      <FlashList
        horizontal
        showsHorizontalScrollIndicator={false}
        data={section.products}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ paddingHorizontal: gutter, gap: s(4) }}
        {...ads.listProps}
        renderItem={({ item }) => (
          <ProductCard
            data={toCardData(item)}
            onPress={() => {
              adClicked(item.adId);
              router.push(`/product/${item.slug}`);
            }}
            accessory={
              <WishlistHeart productId={item.id} title={item.title} returnTo={`/product/${item.slug}`} />
            }
          />
        )}
      />
    </View>
  );
}

export function HomeShopRail({ title, shops }: { title: string; shops: StoreCard[] }) {
  const t = useT();
  const ads = useAdListViews(shops);
  return (
    <View style={{ gap: s(3) }} onLayout={ads.onLayout}>
      <SectionTitle title={title} />
      <FlashList
        horizontal
        showsHorizontalScrollIndicator={false}
        data={shops}
        keyExtractor={(st) => st.id}
        contentContainerStyle={{ paddingHorizontal: gutter, gap: s(4) }}
        {...ads.listProps}
        renderItem={({ item }) => (
          <ShopCard
            width={220}
            data={{
              name: item.name,
              tagline: item.tagline,
              locality: item.locality,
              imageUri: mediaUrl(item.coverImage?.key, 400),
              logoUri: mediaUrl(item.logoImage?.key, 200),
              ratingAvg: item.ratingAvg,
              ratingCount: item.ratingCount,
              etaShort: item.etaShort,
              isOpen: item.isOpen,
              // Only a paid "Featured shop" carries an ad id; it is always labelled.
              isSponsored: !!item.adId,
              sponsoredLabel: t("app.home.sponsored"),
            }}
            onPress={() => {
              adClicked(item.adId);
              router.push(`/shop/${item.slug}`);
            }}
          />
        )}
      />
    </View>
  );
}

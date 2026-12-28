import { OfflineBanner } from "../../src/components/offline-banner";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Badge,
  CategoryTile,
  ErrorState,
  Loading,
  SectionTitle,
  ShopCard,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { router } from "expo-router";
import { useAppT as useT } from "@toumun/i18n/app";
import { useEffect } from "react";
import { Pressable, RefreshControl, ScrollView, View } from "react-native";
import { Headset } from "phosphor-react-native/src/icons/Headset";
import { BannerSet } from "../../src/components/banner-set";
import { BuyAgain } from "../../src/components/buy-again";
import { LatestProducts } from "../../src/components/latest-products";
import { LocalityChip } from "../../src/components/locality-chip";
import { RecentlyViewed } from "../../src/components/recently-viewed";
import { useApi } from "../../src/lib/api";
import { errorMessage } from "../../src/lib/errors";
import { mediaUrl } from "../../src/lib/media";
import { usePlace } from "../../src/lib/place";
import { HomeProductSection, HomeShopRail } from "../../src/components/home-rails";
import { AdViewportProvider, useAdViewport } from "../../src/lib/ads";

export default function Home() {
  const t = useT();
  const api = useApi();
  const qc = useQueryClient();
  const { place, point, ready, shouldPrompt, openPicker } = usePlace();
  // Paid placements count a view only while on screen (lib/ads.tsx).
  const adViewport = useAdViewport();
  const query = useQuery({
    queryKey: ["catalog.home", point],
    queryFn: () => api.catalog.home({ point }),
    enabled: ready,
    // A new locality reloads in place instead of blanking the screen.
    placeholderData: keepPreviousData,
  });

  // First visit (guests too): ask where to deliver, once.
  useEffect(() => {
    if (shouldPrompt) openPicker();
  }, [shouldPrompt, openPicker]);

  if (query.isPending) return <Loading label={t("app.home.loading")} />;
  if (!query.data)
    return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;

  const data = query.data;
  // Older saved copies of Home only had the single `banner`.
  const banners = data.banners?.length ? data.banners : data.banner ? [data.banner] : [];

  return (
    <AdViewportProvider value={adViewport.value}>
      <ScrollView
        {...adViewport.scrollProps}
        refreshControl={
          <RefreshControl
            refreshing={query.isRefetching && !query.isPlaceholderData}
            onRefresh={() => {
              void query.refetch();
              void qc.invalidateQueries({ queryKey: ["catalog.search", "home-latest"] });
            }}
            tintColor={color.navy}
          />
        }
        contentContainerStyle={{ paddingBottom: s(8), gap: s(6) }}
      >
        <View>
          <LocalityChip />
          <OfflineBanner style={{ marginHorizontal: gutter, marginTop: s(2) }} />
        </View>
        <BannerSet banners={banners} />

        <View style={{ paddingHorizontal: gutter, gap: s(1) }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
            <Badge tone={data.promise.deliveringNow ? "success" : "neutral"}>
              {data.promise.deliveringNow
                ? t("app.home.deliveringNow")
                : t("app.home.notDelivering")}
            </Badge>
            <Text variant="bodySm" tone="ink2">
              {t("app.home.shopsOpen", {
                open: data.promise.shopsOpen,
                total: data.promise.shopsTotal,
              })}
            </Text>
          </View>
          <Text variant="h3">{data.promise.etaText}</Text>
          <Text variant="caption" tone="ink3">
            {t("app.home.productsNear", { count: data.promise.products, place: place.label })}
          </Text>
        </View>

        <RecentlyViewed />
        <BuyAgain />

        {data.categories.length > 0 ? (
          <View style={{ gap: s(3) }}>
            <SectionTitle
              title={t("app.home.shopByCategory")}
              action={
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={t("app.home.seeAllCategories")}
                  onPress={() => router.push("/(tabs)/categories")}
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
              data={data.categories}
              keyExtractor={(c) => c.id}
              contentContainerStyle={{ paddingHorizontal: gutter, gap: s(4) }}
              renderItem={({ item }) => (
                <CategoryTile
                  name={item.name}
                  imageUri={mediaUrl(item.image?.key, 200)}
                  onPress={() => router.push(`/category/${item.path}`)}
                />
              )}
            />
          </View>
        ) : null}

        {data.shopsNear.length > 0 ? (
          <HomeShopRail
            title={t("app.home.shopsNear", { place: place.label })}
            shops={data.shopsNear}
          />
        ) : null}

        {data.sections.map((section) => (
          <HomeProductSection key={section.key} section={section} />
        ))}

        {data.trustedSellers.length > 0 ? (
          <View style={{ gap: s(3) }}>
            <SectionTitle title={t("app.home.trustedSellers")} />
            <FlashList
              horizontal
              showsHorizontalScrollIndicator={false}
              data={data.trustedSellers}
              keyExtractor={(st) => st.id}
              contentContainerStyle={{ paddingHorizontal: gutter, gap: s(4) }}
              renderItem={({ item }) => (
                <ShopCard
                  width={220}
                  data={{
                    name: item.name,
                    tagline: item.tagline,
                    locality: item.locality,
                    imageUri: mediaUrl(item.coverImage?.key, 400),
                    ratingAvg: item.ratingAvg,
                    ratingCount: item.ratingCount,
                    etaShort: item.etaShort,
                    isOpen: item.isOpen,
                  }}
                  onPress={() => router.push(`/shop/${item.slug}`)}
                />
              )}
            />
          </View>
        ) : null}

        <LatestProducts point={point} />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("app.home.helpA11y")}
          onPress={() => router.push("/account/support")}
          style={{
            marginHorizontal: gutter,
            flexDirection: "row",
            alignItems: "center",
            gap: s(3),
            padding: s(4),
            borderRadius: 12,
            borderWidth: 1,
            borderColor: color.line,
            backgroundColor: color.surface,
          }}
        >
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: color.navySubtle,
            }}
          >
            <Headset size={20} color={color.navy} />
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="label">{t("app.home.helpTitle")}</Text>
            <Text variant="caption" tone="ink2">
              {t("app.home.helpBody")}
            </Text>
          </View>
        </Pressable>
      </ScrollView>
    </AdViewportProvider>
  );
}

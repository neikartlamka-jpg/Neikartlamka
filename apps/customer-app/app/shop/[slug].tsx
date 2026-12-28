import { useInfiniteQuery } from "@tanstack/react-query";
import { useAppT as useT } from "@toumun/i18n/app";
import { weekHours } from "@toumun/domain";
import {
  Card,
  EmptyState,
  ErrorState,
  Loading,
  ProductCard,
  SectionTitle,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { Image } from "expo-image";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Clock } from "phosphor-react-native/src/icons/Clock";
import { MapPin } from "phosphor-react-native/src/icons/MapPin";
import { Phone } from "phosphor-react-native/src/icons/Phone";
import { Star } from "phosphor-react-native/src/icons/Star";
import { WhatsappLogo } from "phosphor-react-native/src/icons/WhatsappLogo";
import { whatsappLink } from "@toumun/utils/phone";
import { Linking, Pressable, View } from "react-native";
import { useApi } from "../../src/lib/api";
import { errorMessage } from "../../src/lib/errors";
import { mediaUrl } from "../../src/lib/media";
import { toCardData } from "../../src/lib/card";
import { usePullToRefresh } from "../../src/lib/refresh";
import { useProductGrid } from "../../src/lib/layout";
import { usePlace } from "../../src/lib/place";
import { WishlistHeart } from "../../src/components/wishlist-heart";

export default function ShopScreen() {
  const t = useT();
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const api = useApi();
  const { cols, colWidth, cellStyle } = useProductGrid();
  const { point, ready } = usePlace();

  const query = useInfiniteQuery({
    queryKey: ["catalog.store", slug, point],
    queryFn: ({ pageParam }: { pageParam: string | undefined }) =>
      api.catalog.store({ slug, cursor: pageParam, point }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    // Delivery times on the shop and its cards are for the chosen locality.
    enabled: Boolean(slug) && ready,
  });
  const refreshControl = usePullToRefresh(query.refetch);

  if (query.isPending) return <Loading label={t("app.shop.loading")} />;
  if (query.isError)
    return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  const first = query.data.pages[0];
  if (!first)
    return <ErrorState message={t("app.shop.loadError")} onRetry={() => query.refetch()} />;
  const { store, sections } = first;
  const shopWa = store.whatsappPhone
    ? whatsappLink(
        store.whatsappPhone,
        t("app.shop.whatsappMessage", { name: store.name }),
      )
    : null;
  const allItems = query.data.pages.flatMap((p) => p.page.items);
  const hours = weekHours(store.hours);

  return (
    <View style={{ flex: 1, backgroundColor: color.canvas }}>
      <Stack.Screen options={{ title: store.name }} />
      <FlashList
        data={allItems}
        keyExtractor={(p) => p.id}
        key={`grid-${cols}`}
        numColumns={cols}
        refreshControl={refreshControl}
        contentContainerStyle={{ paddingBottom: s(8) }}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
        }}
        ListHeaderComponent={
          <View>
            <View style={{ width: "100%", aspectRatio: 16 / 9, backgroundColor: color.sunken }}>
              {store.coverImage ? (
                <Image
                  source={{ uri: mediaUrl(store.coverImage.key, 800) ?? undefined }}
                  style={{ width: "100%", height: "100%" }}
                  contentFit="cover"
                />
              ) : null}
            </View>
            <View style={{ padding: gutter, gap: s(2) }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: s(3) }}>
                {store.logoImage ? (
                  <Image
                    source={{ uri: mediaUrl(store.logoImage.key, 200) ?? undefined }}
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: 24,
                      borderWidth: 1,
                      borderColor: color.line,
                      backgroundColor: color.sunken,
                    }}
                    contentFit="cover"
                    accessibilityLabel={store.logoImage.alt}
                  />
                ) : null}
                <Text variant="h2" style={{ flexShrink: 1 }}>
                  {store.name}
                </Text>
              </View>
              {store.story ? (
                <Text variant="bodySm" tone="ink2">
                  {store.story}
                </Text>
              ) : store.tagline ? (
                <Text variant="bodySm" tone="ink2">
                  {store.tagline}
                </Text>
              ) : null}
              {store.ratingCount > 0 ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Star size={16} color={color.warning} weight="fill" />
                  <Text variant="bodySm" weight="medium">
                    {store.ratingAvg.toFixed(1)}
                  </Text>
                  <Text variant="bodySm" tone="ink3">
                    ({store.ratingCount}) · {store.etaShort}
                  </Text>
                </View>
              ) : (
                <Text variant="bodySm" tone="ink3">
                  {store.etaShort}
                </Text>
              )}
              <Card style={{ gap: s(2) }}>
                <View style={{ flexDirection: "row", gap: s(2) }}>
                  <MapPin size={18} color={color.ink2} />
                  <Text variant="bodySm" tone="ink2" style={{ flex: 1 }}>
                    {store.address}
                  </Text>
                </View>
                <Pressable
                  onPress={() => Linking.openURL(`tel:${store.phone}`)}
                  accessibilityRole="button"
                  accessibilityLabel={t("app.shop.callA11y", { phone: store.phone })}
                  style={{ flexDirection: "row", gap: s(2), alignItems: "center", minHeight: 44 }}
                >
                  <Phone size={18} color={color.ink2} />
                  <Text variant="bodySm" tone="ink2">
                    {store.phone}
                  </Text>
                </Pressable>
                {hours ? (
                  <View style={{ flexDirection: "row", gap: s(2) }}>
                    <Clock size={18} color={color.ink2} />
                    <View style={{ flex: 1, gap: 4 }}>
                      <Text
                        variant="bodySm"
                        weight="semibold"
                        tone={store.isOpen ? "success" : "ink"}
                        accessibilityLabel={t("app.shop.hoursA11y", {
                          status: store.isOpen ? t("app.shop.openNow") : t("app.shop.closedNow"),
                        })}
                      >
                        {store.isOpen ? t("app.shop.openNow") : t("app.shop.closedNow")}
                      </Text>
                      {hours.map((h) => (
                        <View
                          key={h.day}
                          accessible
                          accessibilityLabel={h.today ? t("app.shop.todayA11y", { hours: h.spoken }) : h.spoken}
                          style={{
                            flexDirection: "row",
                            justifyContent: "space-between",
                            gap: s(4),
                          }}
                        >
                          <Text
                            variant="caption"
                            tone={h.today ? "ink" : "ink2"}
                            weight={h.today ? "semibold" : undefined}
                          >
                            {h.label}
                          </Text>
                          <Text
                            variant="caption"
                            tone={h.today ? "ink" : "ink2"}
                            weight={h.today ? "semibold" : undefined}
                            tabular
                          >
                            {h.text}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>
                ) : null}
                {shopWa ? (
                  <Pressable
                    onPress={() => void Linking.openURL(shopWa).catch(() => undefined)}
                    accessibilityRole="link"
                    style={{ flexDirection: "row", gap: s(2), alignItems: "center", minHeight: 40 }}
                  >
                    <WhatsappLogo size={18} color={color.ink2} />
                    <Text variant="bodySm" tone="ink2">
                      {t("app.shop.whatsapp")}
                    </Text>
                  </Pressable>
                ) : null}
              </Card>
            </View>

            {sections.map((section) => (
              <View key={section.slug} style={{ gap: s(3), marginBottom: s(4) }}>
                <SectionTitle title={section.name} />
                <FlashList
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  data={section.items}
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
            ))}

            <View style={{ paddingHorizontal: gutter, marginBottom: s(2) }}>
              <SectionTitle title={t("app.shop.allProducts")} />
            </View>
          </View>
        }
        ListEmptyComponent={
          <EmptyState title={t("app.shop.emptyTitle")} body={t("app.shop.emptyBody")} />
        }
        ListFooterComponent={
          query.isFetchingNextPage ? <Loading label={t("app.search.loadingMore")} /> : undefined
        }
        renderItem={({ item, index }) => {
          return (
            <View style={cellStyle(index)}>
              <ProductCard
                data={toCardData(item)}
                width={colWidth}
                onPress={() => router.push(`/product/${item.slug}`)}
                accessory={
                  <WishlistHeart
                    productId={item.id}
                    title={item.title}
                    returnTo={`/product/${item.slug}`}
                  />
                }
              />
            </View>
          );
        }}
      />
    </View>
  );
}

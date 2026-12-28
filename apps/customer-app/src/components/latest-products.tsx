import { useInfiniteQuery } from "@tanstack/react-query";
import { LATEST_PRODUCTS_FILTERS } from "@toumun/contracts";
import { useAppT as useT } from "@toumun/i18n/app";
import { Button, ProductCard, SectionTitle, Text, color, gutter, s } from "@toumun/ui-native";
import { router } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, View, useWindowDimensions } from "react-native";
import { useApi } from "../lib/api";
import { toCardData } from "../lib/card";
import { WIDE_MIN } from "../lib/layout";
import type { PlacePoint } from "../lib/place";
import { WishlistHeart } from "./wishlist-heart";

const PAGE = 12;

/**
 * "Latest products" on Home (plan.md 7.1): new items on NEIKart, newest first, with "Show more" for the
 * next page. Second-hand listings are left out (phase1plan.md 9.11), the same as the website. A plain grid
 * inside the Home scroll view: it grows only when the customer asks for more.
 */
export function LatestProducts({ point }: { point: PlacePoint }) {
  const t = useT();
  const api = useApi();
  const win = useWindowDimensions();
  const [measured, setMeasured] = useState(0);
  // Same columns as the category grid (by window size); widths from the space Home actually gets.
  const width = measured || win.width;
  const cols = win.width >= 1024 ? 4 : win.width >= WIDE_MIN ? 3 : 2;
  const gap = s(3);
  const colWidth = Math.floor((width - gutter * 2 - gap * (cols - 1)) / cols);

  const query = useInfiniteQuery({
    queryKey: ["catalog.search", "home-latest", point],
    queryFn: ({ pageParam }: { pageParam: string | undefined }) =>
      api.catalog.search({
        q: "",
        sort: "newest",
        // Every page, the first and each "Show more": new items only, the website's rule.
        filters: LATEST_PRODUCTS_FILTERS,
        limit: PAGE,
        cursor: pageParam,
        point,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
  });

  const items = query.data?.pages.flatMap((p) => p.page.items) ?? [];
  const total = query.data?.pages[0]?.page.total ?? 0;
  if (query.isPending || items.length === 0) return null;
  const moreFailed = query.isFetchNextPageError;

  return (
    <View
      style={{ gap: s(3) }}
      onLayout={(e) => setMeasured(Math.round(e.nativeEvent.layout.width))}
    >
      <SectionTitle
        title={t("app.home.latest")}
        action={
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={t("app.home.latestSeeAll")}
            hitSlop={8}
            onPress={() => router.push("/search?sort=newest&condition=new")}
            style={{ minHeight: 44, justifyContent: "center" }}
          >
            <Text variant="label" tone="ink2">
              {t("app.home.seeAll")}
            </Text>
          </Pressable>
        }
      />
      <View style={{ flexDirection: "row", flexWrap: "wrap", paddingHorizontal: gutter, gap }}>
        {items.map((item) => (
          <ProductCard
            key={item.id}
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
        ))}
      </View>
      <View style={{ alignItems: "center", gap: s(2), paddingHorizontal: gutter }}>
        <Text variant="caption" tone="ink3" tabular accessibilityLiveRegion="polite">
          {t("app.home.latestShowing", { shown: items.length, total })}
        </Text>
        {query.hasNextPage ? (
          <Button
            title={t("app.home.latestMore")}
            variant="secondary"
            loading={query.isFetchingNextPage}
            onPress={() => void query.fetchNextPage()}
            style={{ minWidth: 224 }}
          />
        ) : (
          <Text variant="bodySm" tone="ink2">
            {t("app.home.latestAllSeen")}
          </Text>
        )}
        {moreFailed ? (
          <Text variant="bodySm" tone="danger" accessibilityRole="alert">
            {t("app.home.latestMoreFailed")}
          </Text>
        ) : null}
        {query.isRefetching && !query.isFetchingNextPage ? (
          <ActivityIndicator color={color.navy} accessibilityLabel={t("app.home.refreshing")} />
        ) : null}
      </View>
    </View>
  );
}

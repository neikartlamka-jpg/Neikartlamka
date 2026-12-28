import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useAppT as useT } from "@toumun/i18n/app";
import {
  Button,
  Chip,
  EmptyState,
  ErrorState,
  Loading,
  ProductCard,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { Text } from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { SlidersHorizontal } from "phosphor-react-native/src/icons/SlidersHorizontal";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { CompareBar } from "../../src/components/compare-bar";
import {
  DEFAULT_FILTER_STATE,
  FiltersSheet,
  filterButtonTitle,
  toApiFilters,
  type FilterState,
} from "../../src/components/filters-sheet";
import { LocalityChip } from "../../src/components/locality-chip";
import { useApi } from "../../src/lib/api";
import { errorMessage } from "../../src/lib/errors";
import { toCardData } from "../../src/lib/card";
import { usePullToRefresh } from "../../src/lib/refresh";
import { useProductGrid } from "../../src/lib/layout";
import { usePlace } from "../../src/lib/place";
import { WishlistHeart } from "../../src/components/wishlist-heart";

export default function CategoryScreen() {
  const t = useT();
  const params = useLocalSearchParams<{ path: string | string[] }>();
  const segments = Array.isArray(params.path) ? params.path : params.path ? [params.path] : [];
  const api = useApi();
  const { cols, colWidth, cellStyle } = useProductGrid();
  const { point, ready } = usePlace();

  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTER_STATE);
  const [sheetOpen, setSheetOpen] = useState(false);
  const apiFilters = useMemo(() => toApiFilters(filters), [filters]);

  const query = useInfiniteQuery({
    queryKey: ["catalog.category", segments.join("/"), filters.sort, apiFilters, point],
    queryFn: ({ pageParam }: { pageParam: string | undefined }) =>
      api.catalog.category({
        path: segments,
        sort: filters.sort,
        filters: apiFilters,
        cursor: pageParam,
        limit: 24,
        point,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    // Results are for the chosen delivery locality.
    enabled: segments.length > 0 && ready,
    // Keep the grid (and the open filter sheet) on screen while a new filter loads.
    placeholderData: keepPreviousData,
  });
  const refreshControl = usePullToRefresh(query.refetch);

  if (segments.length === 0) return <ErrorState message={t("app.category.missing")} />;
  if (query.isPending) return <Loading label={t("app.category.loading")} />;
  if (query.isError)
    return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;

  const first = query.data.pages[0];
  if (!first)
    return <ErrorState message={t("app.category.loadError")} onRetry={() => query.refetch()} />;
  const items = query.data.pages.flatMap((p) => p.page.items);
  const facets = first.facets;

  return (
    <View style={{ flex: 1, backgroundColor: color.canvas }}>
      <Stack.Screen options={{ title: first.category.name }} />
      <FlashList
        data={items}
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
          <View style={{ gap: s(3), marginBottom: s(2) }}>
            <LocalityChip />
            <View style={{ paddingHorizontal: gutter, gap: s(3) }}>
              <Text variant="caption" tone="ink3">
                {first.breadcrumbs.map((b) => b.name).join(" / ")}
              </Text>
              {first.children.length > 0 ? (
                <FlashList
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  data={first.children}
                  keyExtractor={(c) => c.id}
                  contentContainerStyle={{ gap: s(2) }}
                  renderItem={({ item }) => (
                    <Chip label={item.name} onPress={() => router.push(`/category/${item.path}`)} />
                  )}
                />
              ) : null}
              <View style={{ flexDirection: "row", alignItems: "center", gap: s(3) }}>
                <Button
                  title={filterButtonTitle(filters, t)}
                  variant="secondary"
                  size="sm"
                  icon={<SlidersHorizontal size={16} color={color.ink} />}
                  onPress={() => setSheetOpen(true)}
                />
                <Text variant="bodySm" tone="ink2">
                  {t("app.category.productCount", { count: first.page.total })}
                </Text>
              </View>
            </View>
          </View>
        }
        ListEmptyComponent={
          <EmptyState
            title={t("app.category.emptyTitle")}
            body={t("app.category.emptyBody")}
          />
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
      <CompareBar />
      <FiltersSheet
        visible={sheetOpen}
        value={filters}
        onChange={setFilters}
        onClose={() => setSheetOpen(false)}
        facets={facets}
        count={query.isPlaceholderData ? null : first.page.total}
      />
    </View>
  );
}

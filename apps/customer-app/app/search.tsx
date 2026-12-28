import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  Button,
  Chip,
  EmptyState,
  ErrorState,
  Field,
  Loading,
  ProductCard,
  Text,
  color,
  gutter,
  s,
} from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { router, useLocalSearchParams } from "expo-router";
import { ClockCounterClockwise } from "phosphor-react-native/src/icons/ClockCounterClockwise";
import { MagnifyingGlass } from "phosphor-react-native/src/icons/MagnifyingGlass";
import { SlidersHorizontal } from "phosphor-react-native/src/icons/SlidersHorizontal";
import { useAppT as useT } from "@toumun/i18n/app";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import {
  DEFAULT_FILTER_STATE,
  FiltersSheet,
  SORT_OPTIONS,
  filterButtonTitle,
  toApiFilters,
  type FilterState,
} from "../src/components/filters-sheet";
import { LocalityChip } from "../src/components/locality-chip";
import { useApi } from "../src/lib/api";
import { useAuth } from "../src/lib/auth-context";
import { clearSearches, loadSearches, recordSearch } from "../src/lib/history";
import { errorMessage } from "../src/lib/errors";
import { resolveHref } from "../src/lib/links";
import { toCardData } from "../src/lib/card";
import { usePullToRefresh } from "../src/lib/refresh";
import { useProductGrid } from "../src/lib/layout";
import { usePlace } from "../src/lib/place";
import { WishlistHeart } from "../src/components/wishlist-heart";

/** Filters a link can open search with ("See all" on Home: `/search?sort=newest&condition=new`). */
function filtersFromParams(p: { sort?: string; condition?: string }): FilterState {
  const sort = SORT_OPTIONS.find((o) => o.value === p.sort)?.value;
  const condition =
    p.condition === "new" || p.condition === "second_hand" ? p.condition : undefined;
  return {
    ...DEFAULT_FILTER_STATE,
    ...(sort ? { sort } : {}),
    ...(condition ? { condition } : {}),
  };
}

export default function Search() {
  const t = useT();
  const params = useLocalSearchParams<{ q?: string; sort?: string; condition?: string }>();
  const api = useApi();
  const { cols, colWidth, cellStyle } = useProductGrid();
  const { point, ready } = usePlace();

  const [text, setText] = useState(params.q ?? "");
  const [submitted, setSubmitted] = useState(params.q ?? "");
  const [filters, setFilters] = useState<FilterState>(() => filtersFromParams(params));
  // Opened from a "See all" link: show the results (and the filter button) without a search word.
  const browsing = Boolean(submitted) || Boolean(params.sort || params.condition);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [seenQ, setSeenQ] = useState(params.q);
  const { me, loading: authLoading } = useAuth();
  const signedIn = Boolean(me);
  const qc = useQueryClient();
  const recentKey = ["engagement.searchHistory", signedIn];
  const recent = useQuery({
    queryKey: recentKey,
    queryFn: () => loadSearches(api, signedIn),
    enabled: !authLoading,
  });

  if (params.q !== seenQ) {
    setSeenQ(params.q);
    if (params.q) {
      setText(params.q);
      setSubmitted(params.q);
    }
  }

  const popular = useQuery({
    queryKey: ["engagement.popularSearches"],
    queryFn: () => api.engagement.popularSearches({ limit: 8 }),
    staleTime: 10 * 60_000,
  });

  const suggest = useQuery({
    queryKey: ["catalog.suggest", text],
    queryFn: () => api.catalog.suggest({ q: text }),
    enabled: text.trim().length > 0 && text !== submitted,
  });

  const apiFilters = useMemo(() => toApiFilters(filters), [filters]);

  const results = useInfiniteQuery({
    queryKey: ["catalog.search", submitted, filters.sort, apiFilters, point],
    queryFn: ({ pageParam }: { pageParam: string | undefined }) =>
      api.catalog.search({
        q: submitted,
        sort: filters.sort,
        filters: apiFilters,
        cursor: pageParam,
        limit: 24,
        point,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    // Results are for the chosen delivery locality.
    enabled: ready,
    // While the filter sheet is open, keep the old results so its count can update in place.
    placeholderData: (prev) => (sheetOpen ? keepPreviousData(prev) : undefined),
  });
  const refreshControl = usePullToRefresh(results.refetch);

  const showSuggestions = text.trim().length > 0 && text !== submitted;

  function submit(q: string) {
    setText(q);
    setSubmitted(q);
    if (q.trim())
      void recordSearch(api, signedIn, q).then(() =>
        qc.invalidateQueries({ queryKey: ["engagement.searchHistory"] }),
      );
  }

  const items = results.data?.pages.flatMap((p) => p.page.items) ?? [];
  const didYouMean = results.data?.pages[0]?.didYouMean ?? null;
  const facets = results.data?.pages[0]?.facets;
  // The suggested word is bold, so the sentence is split around it.
  const didYouMeanParts = t("app.search.didYouMean", { word: "\u0000" }).split("\u0000");

  const recentList =
    recent.data && recent.data.length > 0 ? (
      <View style={{ paddingHorizontal: gutter, gap: s(1) }}>
        <View
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
        >
          <Text variant="label">{t("app.search.recent")}</Text>
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={async () => {
              await clearSearches(api, signedIn);
              qc.setQueryData(recentKey, []);
            }}
          >
            <Text variant="label" tone="ink2">
              {t("app.filters.clear")}
            </Text>
          </Pressable>
        </View>
        {recent.data.map((r) => (
          <Pressable
            key={r}
            onPress={() => submit(r)}
            accessibilityRole="button"
            style={{ flexDirection: "row", alignItems: "center", gap: s(3), minHeight: 44 }}
          >
            <ClockCounterClockwise size={18} color={color.ink3} />
            <Text variant="body">{r}</Text>
          </Pressable>
        ))}
      </View>
    ) : null;
  // What people around here search for most (only queries many different people used).
  const popularList =
    popular.data && popular.data.length > 0 ? (
      <View style={{ paddingHorizontal: gutter, gap: s(2) }}>
        <Text variant="label">{t("app.search.popular")}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
          {popular.data.map((q) => (
            <Chip
              key={q}
              label={q}
              onPress={() => submit(q)}
              accessibilityLabel={t("app.search.searchFor", { query: q })}
            />
          ))}
        </View>
      </View>
    ) : null;
  const recentBlock =
    recentList || popularList ? (
      <View style={{ gap: s(4), paddingBottom: s(3) }}>
        {recentList}
        {popularList}
      </View>
    ) : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: color.canvas }}>
      <View style={{ padding: gutter, gap: s(2) }}>
        <Field
          label={t("nav.search")}
          placeholder={t("app.search.placeholder")}
          value={text}
          onChangeText={setText}
          onSubmitEditing={() => submit(text)}
          returnKeyType="search"
          autoFocus={!params.q}
        />
      </View>

      {showSuggestions ? (
        <View style={{ paddingHorizontal: gutter, gap: s(3) }}>
          {suggest.data?.products.map((p) => (
            <Pressable
              key={`p-${p.slug}`}
              accessibilityRole="link"
              onPress={() => {
                submit(p.title);
                router.push(`/product/${p.slug}`);
              }}
            >
              <Text variant="bodySm">{p.title}</Text>
            </Pressable>
          ))}
          {suggest.data?.categories.map((c) => (
            <Pressable
              key={`c-${c.href}`}
              accessibilityRole="link"
              onPress={() => router.push(resolveHref(c.href))}
            >
              <Text variant="bodySm" tone="ink2">
                {t("app.search.inCategory", { name: c.name })}
              </Text>
            </Pressable>
          ))}
          {suggest.data?.stores.map((st) => (
            <Pressable
              key={`s-${st.slug}`}
              accessibilityRole="link"
              onPress={() => router.push(`/shop/${st.slug}`)}
            >
              <Text variant="bodySm" tone="ink2">
                {t("app.search.shopName", { name: st.name })}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : (
        <FlashList
          data={items}
          keyExtractor={(p) => p.id}
          key={`grid-${cols}`}
          numColumns={cols}
          refreshControl={refreshControl}
          contentContainerStyle={{ paddingBottom: s(8) }}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (results.hasNextPage && !results.isFetchingNextPage) void results.fetchNextPage();
          }}
          ListHeaderComponent={
            <View style={{ gap: s(3) }}>
              <LocalityChip />
              {browsing ? (
                <View style={{ paddingHorizontal: gutter, gap: s(2), marginBottom: s(1) }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: s(3) }}>
                    <Button
                      title={filterButtonTitle(filters, t)}
                      variant="secondary"
                      size="sm"
                      icon={<SlidersHorizontal size={16} color={color.ink} />}
                      onPress={() => setSheetOpen(true)}
                    />
                    {results.data ? (
                      <Text variant="bodySm" tone="ink2">
                        {t("app.search.resultCount", {
                          count: results.data.pages[0]?.page.total ?? 0,
                        })}
                      </Text>
                    ) : null}
                  </View>
                  {didYouMean ? (
                    <Pressable accessibilityRole="button" onPress={() => submit(didYouMean)}>
                      <Text variant="bodySm" tone="ink2">
                        {didYouMeanParts[0]}
                        <Text variant="bodySm" weight="semibold">
                          {didYouMean}
                        </Text>
                        {didYouMeanParts[1]}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : (
                recentBlock
              )}
            </View>
          }
          ListEmptyComponent={
            results.isPending ? (
              <Loading label={t("app.search.searching")} />
            ) : results.isError ? (
              <ErrorState message={errorMessage(results.error)} onRetry={() => results.refetch()} />
            ) : browsing ? (
              <EmptyState title={t("app.search.noResults")} body={t("app.search.noResultsBody")} />
            ) : (
              <EmptyState
                title={t("app.search.emptyTitle")}
                body={t("app.search.emptyBody")}
                icon={<MagnifyingGlass size={32} color={color.ink3} />}
              />
            )
          }
          ListFooterComponent={
            results.isFetchingNextPage ? <Loading label={t("app.search.loadingMore")} /> : undefined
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
      )}
      <FiltersSheet
        visible={sheetOpen}
        value={filters}
        onChange={setFilters}
        onClose={() => setSheetOpen(false)}
        facets={facets}
        count={results.isPlaceholderData ? null : (results.data?.pages[0]?.page.total ?? null)}
      />
    </View>
  );
}

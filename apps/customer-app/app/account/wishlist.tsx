import { useQuery } from "@tanstack/react-query";
import {
  Button,
  EmptyState,
  ErrorState,
  Loading,
  ProductCard,
  Text,
  gutter,
  s,
} from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { router } from "expo-router";
import { useWindowDimensions, View } from "react-native";
import { RequireAuth } from "../../src/components/require-auth";
import { WishlistHeart } from "../../src/components/wishlist-heart";
import { useApi } from "../../src/lib/api";
import { toCardData } from "../../src/lib/card";
import { errorMessage } from "../../src/lib/errors";
import { usePlace } from "../../src/lib/place";
import { usePullToRefresh } from "../../src/lib/refresh";
import { useWishlist } from "../../src/lib/wishlist";
import { useAppT as useT } from "@toumun/i18n/app";

export default function WishlistScreen() {
  return (
    <RequireAuth next="/account/wishlist">
      <WishlistBody />
    </RequireAuth>
  );
}

function WishlistBody() {
  const t = useT();
  const api = useApi();
  const wishlist = useWishlist();
  const { width } = useWindowDimensions();
  const colWidth = (width - gutter * 2 - s(3)) / 2;
  const { point, ready } = usePlace();
  const query = useQuery({
    queryKey: ["engagement.wishlist", point],
    queryFn: () => api.engagement.wishlist({ point }),
    enabled: ready,
  });
  const refresh = usePullToRefresh(() => query.refetch());

  // Un-hearting removes the card straight away (the heart updates the id list optimistically).
  const items = (query.data ?? []).filter((p) => !wishlist.ready || wishlist.has(p.id));

  if (query.isPending) return <Loading label={t("app.wishlist.loading")} />;
  if (query.isError)
    return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  if (items.length === 0)
    return (
      <View style={{ flex: 1, justifyContent: "center", padding: gutter, gap: s(4) }}>
        <EmptyState
          title={t("app.wishlist.emptyTitle")}
          body={t("app.wishlist.emptyBody")}
        />
        <Button title={t("app.wishlist.startBrowsing")} variant="secondary" onPress={() => router.push("/(tabs)")} />
      </View>
    );

  return (
    <FlashList
      data={items}
      numColumns={2}
      keyExtractor={(p) => p.id}
      refreshControl={refresh}
      contentContainerStyle={{ paddingTop: s(3), paddingBottom: s(10) }}
      ListHeaderComponent={
        <Text
          variant="bodySm"
          tone="ink2"
          style={{ paddingHorizontal: gutter, marginBottom: s(3) }}
        >
          {t("app.wishlist.savedCount", { count: items.length })}
        </Text>
      }
      renderItem={({ item, index }) => {
        const isLeft = index % 2 === 0;
        return (
          <View
            style={{
              marginLeft: isLeft ? gutter : s(2),
              marginRight: isLeft ? s(2) : gutter,
              marginBottom: s(3),
            }}
          >
            <ProductCard
              data={toCardData(item)}
              width={colWidth}
              onPress={() => router.push(`/product/${item.slug}`)}
              accessory={
                <WishlistHeart
                  productId={item.id}
                  title={item.title}
                  returnTo="/account/wishlist"
                />
              }
            />
          </View>
        );
      }}
    />
  );
}

import { OfflineBanner } from "../../src/components/offline-banner";
import { useQuery } from "@tanstack/react-query";
import { useAppT as useT } from "@toumun/i18n/app";
import { ErrorState, Loading, Text, color, gutter, s } from "@toumun/ui-native";
import { FlashList } from "@shopify/flash-list";
import { Image } from "expo-image";
import { router } from "expo-router";
import { CaretRight } from "phosphor-react-native/src/icons/CaretRight";
import { Pressable, View } from "react-native";
import { useApi } from "../../src/lib/api";
import { errorMessage } from "../../src/lib/errors";
import { mediaUrl } from "../../src/lib/media";
import { usePullToRefresh } from "../../src/lib/refresh";

export default function Categories() {
  const t = useT();
  const api = useApi();
  const query = useQuery({
    queryKey: ["catalog.categories"],
    queryFn: () => api.catalog.categories({}),
  });
  const refreshControl = usePullToRefresh(query.refetch);

  if (query.isPending) return <Loading label={t("app.categories.loading")} />;
  if (!query.data)
    return <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} />;

  return (
    <FlashList
      data={query.data}
      keyExtractor={(c) => c.id}
      refreshControl={refreshControl}
      contentContainerStyle={{ paddingVertical: s(2) }}
      ListHeaderComponent={
        <OfflineBanner style={{ marginHorizontal: gutter, marginBottom: s(2) }} />
      }
      ItemSeparatorComponent={() => (
        <View style={{ height: 1, backgroundColor: color.line, marginLeft: gutter + 56 + 12 }} />
      )}
      renderItem={({ item }) => (
        <Pressable
          onPress={() => router.push(`/category/${item.path}`)}
          accessibilityRole="button"
          accessibilityLabel={item.name}
          style={({ pressed }) => [
            {
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              paddingHorizontal: gutter,
              minHeight: 64,
            },
            pressed ? { backgroundColor: color.sunken } : null,
          ]}
        >
          <View
            style={{
              width: 56,
              height: 56,
              borderRadius: 12,
              backgroundColor: color.sunken,
              overflow: "hidden",
            }}
          >
            {item.image ? (
              <Image
                source={{ uri: mediaUrl(item.image.key, 200) ?? undefined }}
                style={{ width: "100%", height: "100%" }}
                contentFit="cover"
              />
            ) : null}
          </View>
          <Text variant="body" style={{ flex: 1 }}>
            {item.name}
          </Text>
          <CaretRight size={18} color={color.ink3} />
        </Pressable>
      )}
    />
  );
}

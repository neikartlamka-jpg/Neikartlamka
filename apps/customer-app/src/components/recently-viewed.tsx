import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Text } from "@toumun/ui-native";
import { Pressable } from "react-native";
import { useApi } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import { clearRecentlyViewed, loadRecentlyViewed } from "../lib/history";
import { usePlace } from "../lib/place";
import { ProductRail } from "./product-rail";
import { useAppT as useT } from "@toumun/i18n/app";

/** "Recently viewed" row; hidden when empty. `excludeId` leaves out the product on screen. */
export function RecentlyViewed({ excludeId }: { excludeId?: string }) {
  const t = useT();
  const api = useApi();
  const { me, loading } = useAuth();
  const qc = useQueryClient();
  const signedIn = Boolean(me);
  const { point, ready } = usePlace();
  const query = useQuery({
    queryKey: ["engagement.recentlyViewed", signedIn, point],
    queryFn: () => loadRecentlyViewed(api, signedIn, 13, point),
    enabled: !loading && ready,
  });
  const items = (query.data ?? []).filter((p) => p.id !== excludeId).slice(0, 12);
  return (
    <ProductRail
      title={t("app.recent.title")}
      items={items}
      action={
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={async () => {
            await clearRecentlyViewed(api, signedIn);
            qc.setQueriesData({ queryKey: ["engagement.recentlyViewed", signedIn] }, []);
          }}
        >
          <Text variant="label" tone="ink2">
            {t("app.recent.clear")}
          </Text>
        </Pressable>
      }
    />
  );
}

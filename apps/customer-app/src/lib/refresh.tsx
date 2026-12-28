import { color } from "@toumun/ui-native";
import { useCallback, useState } from "react";
import { RefreshControl } from "react-native";

/**
 * Pull to refresh for a list (pass the result as `refreshControl`). Only the user's pull shows the
 * spinner; a background refetch stays quiet.
 */
export function usePullToRefresh(refetch: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void refetch().finally(() => setRefreshing(false));
  }, [refetch]);
  return (
    <RefreshControl
      refreshing={refreshing}
      onRefresh={onRefresh}
      tintColor={color.navy}
      colors={[color.navy]}
    />
  );
}

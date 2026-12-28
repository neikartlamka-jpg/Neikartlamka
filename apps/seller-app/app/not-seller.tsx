import { StyleSheet, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Storefront } from "phosphor-react-native/src/icons/Storefront";
import { Button, EmptyState, color } from "@toumun/ui-native";
import { useAuth } from "../src/lib/auth-context";
import { ts } from "@toumun/i18n/seller";

/**
 * For accounts this app can't open: no shop or rider profile, or (reason=platform) the account that runs NEIKart's
 * own store, which staff manage from the admin panel (phase2plan.md 4.18).
 */
export default function NotSeller() {
  const { signOut } = useAuth();
  const insets = useSafeAreaInsets();
  const platform = useLocalSearchParams<{ reason?: string }>().reason === "platform";
  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <EmptyState
        icon={<Storefront size={40} color={color.ink3} />}
        title={platform ? ts("seller.platformStore.title") : ts("seller.auth.notSellerTitle")}
        body={
          platform
            ? `${ts("seller.platformStore.body")} ${ts("seller.platformStore.next")}`
            : ts("seller.auth.notSellerBody")
        }
        action={<Button title={ts("seller.common.signOut")} variant="secondary" onPress={() => void signOut()} />}
      />
    </View>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });

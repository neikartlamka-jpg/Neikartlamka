import { color, gutter, s } from "@toumun/ui-native";
import { DevicesCard } from "@toumun/ui-native/account";
import { Stack } from "expo-router";
import { useAppT as useT } from "@toumun/i18n/app";
import { ScrollView } from "react-native";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";

/** Where this account is signed in, with sign-out for one device or all the others. */
export default function DevicesScreen() {
  const t = useT();
  return (
    <RequireAuth next="/account/devices">
      <Stack.Screen options={{ title: t("app.devices.title") }} />
      <DevicesBody />
    </RequireAuth>
  );
}

function DevicesBody() {
  const api = useApi();
  return (
    <ScrollView
      style={{ backgroundColor: color.canvas }}
      contentContainerStyle={{ padding: gutter, gap: s(5), paddingBottom: s(10) }}
    >
      <DevicesCard api={api} />
    </ScrollView>
  );
}

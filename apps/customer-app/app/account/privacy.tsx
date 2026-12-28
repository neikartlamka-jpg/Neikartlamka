import { useQuery, useQueryClient } from "@tanstack/react-query";
import { color, gutter, s } from "@toumun/ui-native";
import { ConsentsCard, DataExportCard, DeleteAccountCard } from "@toumun/ui-native/account";
import { Directory, File, Paths } from "expo-file-system";
import { Stack } from "expo-router";
import { useAppT as useT } from "@toumun/i18n/app";
import * as Sharing from "expo-sharing";
import { KeyboardAvoidingView, Platform, ScrollView, Share } from "react-native";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";
import { useAuth } from "../../src/lib/auth-context";
import { tNow } from "../../src/lib/i18n";

/** Consents (list and withdraw), "Download my data" and the account deletion request (phase1plan.md privacy). */
export default function PrivacyScreen() {
  const t = useT();
  return (
    <RequireAuth next="/account/privacy">
      <Stack.Screen options={{ title: t("app.privacy.title") }} />
      <PrivacyBody />
    </RequireAuth>
  );
}

/** Writes the export to the cache and opens the share sheet (save to Files, Drive, email…). */
async function shareExport(fileName: string, json: string) {
  if (Platform.OS !== "web" && (await Sharing.isAvailableAsync())) {
    const dir = new Directory(Paths.cache, "exports");
    if (!dir.exists) dir.create({ idempotent: true });
    const file = new File(dir, fileName);
    if (file.exists) file.delete();
    file.create();
    file.write(json);
    await Sharing.shareAsync(file.uri, {
      mimeType: "application/json",
      UTI: "public.json",
      dialogTitle: tNow()("app.privacy.exportTitle"),
    });
    return;
  }
  await Share.share({ title: fileName, message: json });
}

function PrivacyBody() {
  const api = useApi();
  const auth = useAuth();
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: ["account.settings"],
    queryFn: () => api.account.settings({}),
  });
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        style={{ backgroundColor: color.canvas }}
        contentContainerStyle={{ padding: gutter, gap: s(5), paddingBottom: s(10) }}
        keyboardShouldPersistTaps="handled"
      >
        <ConsentsCard
          api={api}
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: ["account.settings"] });
            void auth.refresh();
          }}
        />
        <DataExportCard api={api} onExport={shareExport} />
        {settings.data ? (
          <DeleteAccountCard
            api={api}
            request={settings.data.deletionRequest}
            onRequested={() =>
              void queryClient.invalidateQueries({ queryKey: ["account.settings"] })
            }
          />
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

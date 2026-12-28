import { gutter, s, color } from "@toumun/ui-native";
import { SecuritySections } from "@toumun/ui-native/account";
import { Stack } from "expo-router";
import { useAppT as useT } from "@toumun/i18n/app";
import { KeyboardAvoidingView, Platform, ScrollView } from "react-native";
import { RequireAuth } from "../../src/components/require-auth";
import { useApi } from "../../src/lib/api";
import { useAuth } from "../../src/lib/auth-context";

/** Ways to sign in, password and mobile number (phase1plan.md account settings; step-up codes for changes). */
export default function SecurityScreen() {
  const t = useT();
  return (
    <RequireAuth next="/account/security">
      <Stack.Screen options={{ title: t("app.security.title") }} />
      <SecurityBody />
    </RequireAuth>
  );
}

function SecurityBody() {
  const api = useApi();
  const auth = useAuth();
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
        <SecuritySections api={api} onSignInChanged={() => void auth.refresh()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

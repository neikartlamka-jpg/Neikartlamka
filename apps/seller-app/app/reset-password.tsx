import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import * as Haptics from "expo-haptics";
import { Button, Field, Notice, Text, color, gutter, s } from "@toumun/ui-native";
import { resetPassword } from "../src/lib/email-auth";
import { ts } from "@toumun/i18n/seller";
import { MIN_PASSWORD_LENGTH } from "@toumun/domain";

/** Opened from the reset email (toumunseller://reset-password?token=…). Sets the new password, then back to sign in. */
export default function ResetPasswordScreen() {
  const { token } = useLocalSearchParams<{ token?: string }>();
  const insets = useSafeAreaInsets();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<{ password?: string; confirm?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);

  async function submit() {
    const next: typeof errors = {};
    if (password.length < MIN_PASSWORD_LENGTH) next.password = ts("seller.auth.errorPasswordShort");
    else if (confirm !== password) next.confirm = ts("seller.auth.passwordsDontMatch");
    setErrors(next);
    if (Object.keys(next).length || !token) return;
    setBusy(true);
    try {
      await resetPassword(token, password);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      router.replace({ pathname: "/(auth)/sign-in", params: { reset: "1" } });
    } catch (e) {
      setErrors({ form: e instanceof Error ? e.message : ts("seller.auth.couldntChangePassword") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={[styles.body, { paddingTop: insets.top + s(8), paddingBottom: insets.bottom + s(8) }]} keyboardShouldPersistTaps="handled">
        <View style={styles.head}>
          <Text variant="h1" accessibilityRole="header">
            {ts("seller.auth.newPasswordTitle")}
          </Text>
          <Text variant="body" tone="ink2">
            {ts("seller.auth.newPasswordSubtitleApp")}
          </Text>
        </View>
        {!token ? (
          <>
            <Notice tone="danger">{ts("seller.auth.resetIncomplete")}</Notice>
            <Button title={ts("seller.auth.goToSignIn")} onPress={() => router.replace("/(auth)/sign-in")} full />
          </>
        ) : (
          <>
            <Field
              label={ts("seller.auth.newPassword")}
              help={ts("seller.auth.passwordHint")}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              autoCapitalize="none"
              maxLength={128}
              error={errors.password}
              autoFocus
            />
            <Field
              label={ts("seller.auth.typeItAgain")}
              value={confirm}
              onChangeText={setConfirm}
              secureTextEntry
              autoComplete="new-password"
              textContentType="newPassword"
              autoCapitalize="none"
              maxLength={128}
              error={errors.confirm}
              returnKeyType="done"
              onSubmitEditing={submit}
            />
            {errors.form ? <Notice tone="danger">{errors.form}</Notice> : null}
            <Button title={ts("seller.auth.saveNewPassword")} onPress={submit} loading={busy} full />
            <Button title={ts("seller.auth.backToSignIn")} variant="ghost" onPress={() => router.replace("/(auth)/sign-in")} full />
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: color.canvas },
  body: { flexGrow: 1, paddingHorizontal: gutter, gap: s(5), maxWidth: 472, width: "100%" },
  head: { gap: s(2) },
});

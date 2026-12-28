import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Share, StyleSheet, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Redirect, Stack } from "expo-router";
import { PayoutInput, type OnboardingState } from "@toumun/contracts";
import {
  Button,
  Card,
  Chip,
  Field,
  Loading,
  Notice,
  SectionTitle,
  Text,
  color,
  fontFamily,
  gutter,
  s,
} from "@toumun/ui-native";
import {
  ConsentsCard,
  DataExportCard,
  DeleteAccountCard,
  DevicesCard,
  NotificationChoicesCard,
  SecuritySections,
  StepUpCode,
} from "@toumun/ui-native/account";
import type { ApiClient } from "@toumun/api-client";
import { PreferencesCard } from "@toumun/ui-native/prefs";
import { useAuth } from "../src/lib/auth-context";
import { prefs } from "../src/lib/prefs";
import { useOnboardingState, useStaffMe } from "../src/lib/queries";
import { ts } from "@toumun/i18n/seller";
import { useSensitiveScreen } from "../src/lib/screen-privacy";

/**
 * Account settings for shop owners and staff (phase1plan.md seller account settings, gap S7): ways to sign in,
 * password, mobile number, signed-in devices, notifications, privacy, and — for the owner of a live shop —
 * the payout account, changed only after a step-up code.
 */
export default function AccountSettingsScreen() {
  useSensitiveScreen("account-security");
  const { api, me, loading, refresh } = useAuth();
  const queryClient = useQueryClient();
  const staff = useStaffMe(!loading && Boolean(me));
  const isOwner = staff.data?.role === "owner";
  const settings = useQuery({
    queryKey: ["account", "settings"],
    queryFn: () => api.account.settings({}),
    enabled: Boolean(me),
  });

  if (loading) return <Loading label={ts("seller.common.loading")} />;
  if (!me) return <Redirect href="/" />;

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Stack.Screen
        options={{
          headerShown: true,
          title: ts("seller.account.settingsTitle"),
          headerShadowVisible: false,
          headerStyle: { backgroundColor: color.canvas },
          headerTitleStyle: { fontFamily: fontFamily.semibold, fontSize: 18, color: color.ink },
          headerTintColor: color.navy,
        }}
      />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <SecuritySections api={api} onSignInChanged={() => void refresh()} />
        {isOwner ? <PayoutChangeCard api={api} /> : null}
        <DevicesCard api={api} />
        <NotificationChoicesCard api={api} audience="seller" />
        <PreferencesCard store={prefs} />
        <ConsentsCard api={api} />
        <DataExportCard
          api={api}
          onExport={async (fileName, json) => {
            await Share.share({ title: fileName, message: json });
          }}
        />
        {settings.data ? (
          <DeleteAccountCard
            api={api}
            request={settings.data.deletionRequest}
            extraNote={isOwner ? ts("seller.account.privacy.ownerDeleteNote") : undefined}
            onRequested={() =>
              void queryClient.invalidateQueries({ queryKey: ["account", "settings"] })
            }
          />
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Where payouts go. A live shop's owner can switch it, after a security code; the new account is checked before the next payout. */
function PayoutChangeCard({ api }: { api: ApiClient }) {
  const queryClient = useQueryClient();
  const onboarding = useOnboardingState();
  const current = onboarding.data?.payout ?? null;
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<"bank" | "upi">("bank");
  const [holderName, setHolderName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [ifsc, setIfsc] = useState("");
  const [upiId, setUpiId] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const candidate =
    method === "bank"
      ? {
          method,
          holderName: holderName.trim(),
          accountNumber: accountNumber.trim(),
          ifsc: ifsc.trim().toUpperCase(),
        }
      : { method, holderName: holderName.trim(), upiId: upiId.trim().toLowerCase() };
  const parsed = PayoutInput.safeParse(candidate);
  const firstIssue = parsed.success ? null : (parsed.error.issues[0]?.message ?? null);
  const touched =
    holderName.length > 0 &&
    (method === "bank" ? accountNumber.length > 0 && ifsc.length > 0 : upiId.length > 0);

  async function save() {
    if (!parsed.success) return;
    setBusy(true);
    setError(null);
    try {
      const next: OnboardingState = await api.onboarding.savePayout({
        ...parsed.data,
        stepUpCode: code,
      });
      queryClient.setQueryData(["onboarding", "state"], next);
      void queryClient.invalidateQueries({ queryKey: ["seller", "payouts"] });
      setOpen(false);
      setDone(true);
      setAccountNumber("");
      setUpiId("");
      setCode("");
    } catch (e) {
      setError(
        e instanceof Error && e.message ? e.message : ts("seller.account.payout.saveFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  const summary = !current
    ? ts("seller.account.payout.noneOnFile")
    : current.method === "bank"
      ? ts("seller.account.payout.bankSummary", {
          last4: current.accountLast4 ?? "····",
          ifsc: current.ifsc ?? "",
          holder: current.holderName,
        })
      : ts("seller.account.payout.upiSummary", {
          upiId: current.upiId ?? "",
          holder: current.holderName,
        });

  return (
    <View style={styles.block}>
      <SectionTitle title={ts("seller.account.payout.heading")} />
      <Card style={styles.card}>
        <Text variant="bodySm" tone="ink2">
          {onboarding.isPending ? ts("seller.common.loadingEllipsis") : summary}
        </Text>
        {done ? <Notice tone="success">{ts("seller.account.payout.savedApp")}</Notice> : null}
        {!open ? (
          <Button
            title={ts("seller.account.payout.change")}
            variant="secondary"
            onPress={() => {
              setDone(false);
              setHolderName(current?.holderName ?? "");
              setOpen(true);
            }}
          />
        ) : (
          <View style={styles.card}>
            <View style={styles.chipRow}>
              <Chip
                label={ts("seller.account.bankAccount")}
                selected={method === "bank"}
                onPress={() => setMethod("bank")}
              />
              <Chip
                label={ts("seller.account.upi")}
                selected={method === "upi"}
                onPress={() => setMethod("upi")}
              />
            </View>
            <Field
              label={ts("seller.account.payout.holderNameApp")}
              value={holderName}
              onChangeText={setHolderName}
              autoCapitalize="words"
            />
            {method === "bank" ? (
              <>
                <Field
                  label={ts("seller.account.payout.accountNumber")}
                  value={accountNumber}
                  onChangeText={(t) => setAccountNumber(t.replace(/\D/g, "").slice(0, 18))}
                  keyboardType="number-pad"
                />
                <Field
                  label={ts("seller.account.ifsc")}
                  help={ts("seller.account.payout.ifscHelpApp")}
                  value={ifsc}
                  onChangeText={(t) => setIfsc(t.toUpperCase())}
                  autoCapitalize="characters"
                  maxLength={11}
                />
              </>
            ) : (
              <Field
                label={ts("seller.account.upiId")}
                help={ts("seller.account.payout.upiHelpApp")}
                value={upiId}
                onChangeText={setUpiId}
                autoCapitalize="none"
                keyboardType="email-address"
              />
            )}
            {touched && firstIssue ? (
              <Text variant="bodySm" tone="danger">
                {firstIssue}
              </Text>
            ) : null}
            <StepUpCode api={api} purpose="payout" value={code} onChange={setCode} />
            {error ? <Notice tone="danger">{error}</Notice> : null}
            <Button
              title={ts("seller.account.payout.save")}
              loading={busy}
              disabled={!parsed.success || code.length !== 6}
              onPress={() => void save()}
            />
            <Button
              title={ts("seller.common.cancel")}
              variant="ghost"
              onPress={() => setOpen(false)}
            />
          </View>
        )}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { padding: gutter, gap: s(5), paddingBottom: s(10) },
  block: { gap: s(3) },
  card: { gap: s(3) },
  chipRow: { flexDirection: "row", gap: s(2) },
});

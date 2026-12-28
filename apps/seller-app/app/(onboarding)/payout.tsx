import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import type { OnboardingState } from "@toumun/contracts";
import { Button, Chip, Field, Notice, gutter, s } from "@toumun/ui-native";
import { ts } from "@toumun/i18n/seller";
import { useAuth } from "../../src/lib/auth-context";
import { useOnboardingState } from "../../src/lib/queries";
import { useSensitiveScreen } from "../../src/lib/screen-privacy";

export default function PayoutForm() {
  useSensitiveScreen("payout-account");
  const router = useRouter();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const onboarding = useOnboardingState();
  const existing = onboarding.data?.payout;

  const [method, setMethod] = useState<"bank" | "upi">(existing?.method ?? "bank");
  const [holderName, setHolderName] = useState(existing?.holderName ?? "");
  const [accountNumber, setAccountNumber] = useState("");
  const [ifsc, setIfsc] = useState(existing?.ifsc ?? "");
  const [upiId, setUpiId] = useState(existing?.upiId ?? "");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      method === "bank"
        ? api.onboarding.savePayout({ method: "bank", holderName: holderName.trim(), accountNumber: accountNumber.trim(), ifsc: ifsc.trim().toUpperCase() })
        : api.onboarding.savePayout({ method: "upi", holderName: holderName.trim(), upiId: upiId.trim().toLowerCase() }),
    onSuccess: (next: OnboardingState) => {
      queryClient.setQueryData(["onboarding", "state"], next);
      router.back();
    },
    onError: () => setError(ts("seller.onboarding.errCheckDetails")),
  });

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.chipRow}>
          <Chip label={ts("seller.onboarding.bankAccount")} selected={method === "bank"} onPress={() => setMethod("bank")} />
          <Chip label={ts("seller.onboarding.upi")} selected={method === "upi"} onPress={() => setMethod("upi")} />
        </View>
        <Field label={ts("seller.onboarding.holderName")} value={holderName} onChangeText={setHolderName} autoCapitalize="words" />
        {method === "bank" ? (
          <>
            <Field
              label={ts("seller.onboarding.accountNumber")}
              help={existing?.accountLast4 ? ts("seller.onboarding.savedEndsKeep", { last4: existing.accountLast4 }) : undefined}
              value={accountNumber}
              onChangeText={(t) => setAccountNumber(t.replace(/\D/g, "").slice(0, 18))}
              keyboardType="number-pad"
            />
            <Field label={ts("seller.onboarding.ifsc")} value={ifsc} onChangeText={(t) => setIfsc(t.toUpperCase())} autoCapitalize="characters" maxLength={11} />
          </>
        ) : (
          <Field label={ts("seller.onboarding.upiId")} value={upiId} onChangeText={setUpiId} autoCapitalize="none" placeholder="name@bank" />
        )}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Button title={ts("seller.common.save")} onPress={() => save.mutate()} loading={save.isPending} full />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { padding: gutter, gap: s(5) },
  chipRow: { flexDirection: "row", gap: 8 },
});

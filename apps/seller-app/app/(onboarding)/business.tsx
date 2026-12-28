import { useState } from "react";
import { KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { BUSINESS_TYPES, type OnboardingState } from "@toumun/contracts";
import { Button, Chip, Field, Notice, Text, color, gutter, radius, s } from "@toumun/ui-native";
import { ts } from "@toumun/i18n/seller";
import { useAuth } from "../../src/lib/auth-context";
import { useOnboardingState } from "../../src/lib/queries";

const SITE = process.env.EXPO_PUBLIC_SITE_URL ?? "https://neikart.in";

const TYPE_LABEL: Record<(typeof BUSINESS_TYPES)[number], string> = {
  individual: ts("seller.onboarding.businessType.individual"),
  proprietorship: ts("seller.onboarding.businessType.proprietorship"),
  partnership: ts("seller.onboarding.businessType.partnership"),
  llp: ts("seller.onboarding.businessType.llp"),
  company: ts("seller.onboarding.businessType.company"),
};

export default function BusinessForm() {
  const router = useRouter();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const onboarding = useOnboardingState();
  const existing = onboarding.data?.business;
  const termsOnFile = onboarding.data?.termsAccepted ?? false;
  const [agree, setAgree] = useState(termsOnFile);

  const [legalName, setLegalName] = useState(existing?.legalName ?? "");
  const [displayName, setDisplayName] = useState(existing?.displayName ?? "");
  const [businessType, setBusinessType] = useState<(typeof BUSINESS_TYPES)[number]>(existing?.businessType ?? "individual");
  const [pan, setPan] = useState("");
  const [panHolderName, setPanHolderName] = useState(existing?.panHolderName ?? "");
  const [gstin, setGstin] = useState(existing?.gstin ?? "");
  const [gstEnrolmentNo, setGstEnrolmentNo] = useState(existing?.gstEnrolmentNo ?? "");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => {
      if (!termsOnFile && !agree) throw new Error("terms");
      return api.onboarding.saveBusiness({
        legalName: legalName.trim(),
        displayName: displayName.trim(),
        businessType,
        pan: pan.trim() ? pan.trim().toUpperCase() : undefined,
        panHolderName: panHolderName.trim(),
        gstin: gstin.trim() ? gstin.trim().toUpperCase() : undefined,
        gstEnrolmentNo: gstEnrolmentNo.trim() || undefined,
        acceptTerms: termsOnFile ? undefined : true,
        channel: "app",
      });
    },
    onSuccess: (next: OnboardingState) => {
      queryClient.setQueryData(["onboarding", "state"], next);
      router.back();
    },
    onError: (e) =>
      setError(e instanceof Error && e.message === "terms" ? ts("seller.onboarding.errTerms") : ts("seller.onboarding.errCheckDetails")),
  });

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Field label={ts("seller.onboarding.legalName")} value={legalName} onChangeText={setLegalName} placeholder={ts("seller.onboarding.legalNamePlaceholder")} autoCapitalize="words" />
        <Field label={ts("seller.onboarding.displayName")} value={displayName} onChangeText={setDisplayName} placeholder={ts("seller.onboarding.displayNamePlaceholder")} autoCapitalize="words" />
        <View style={styles.chipRow}>
          {BUSINESS_TYPES.map((t) => (
            <Chip key={t} label={TYPE_LABEL[t]} selected={businessType === t} onPress={() => setBusinessType(t)} />
          ))}
        </View>
        <Field
          label={ts("seller.onboarding.pan")}
          help={existing?.panLast4 ? ts("seller.onboarding.savedEndsKeep", { last4: existing.panLast4 }) : "ABCDE1234F"}
          value={pan}
          onChangeText={(t) => setPan(t.toUpperCase())}
          autoCapitalize="characters"
          maxLength={10}
        />
        <Field label={ts("seller.onboarding.nameOnPan")} value={panHolderName} onChangeText={setPanHolderName} autoCapitalize="words" />
        <Field label={ts("seller.onboarding.gstinOptional")} value={gstin} onChangeText={(t) => setGstin(t.toUpperCase())} autoCapitalize="characters" maxLength={15} />
        <Field label={ts("seller.onboarding.gstEnrolmentOptional")} value={gstEnrolmentNo} onChangeText={setGstEnrolmentNo} />
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: agree, disabled: termsOnFile }}
          disabled={termsOnFile}
          onPress={() => setAgree((a) => !a)}
          style={styles.agree}
        >
          <View style={[styles.box, agree ? styles.boxOn : null]}>{agree ? <Text style={styles.tick}>✓</Text> : null}</View>
          <Text variant="bodySm" style={styles.flex}>
            {/* The two links sit inside one message; split it around their placeholders. */}
            {ts("seller.onboarding.sellerTermsAgree")
              .split(/(\{terms\}|\{privacy\})/)
              .map((part, i) =>
                part === "{terms}" || part === "{privacy}" ? (
                  <Text
                    key={i}
                    variant="bodySm"
                    style={styles.link}
                    onPress={() => Linking.openURL(`${SITE}/legal/${part === "{terms}" ? "seller-terms" : "privacy"}`)}
                  >
                    {part === "{terms}" ? ts("seller.onboarding.sellerTerms") : ts("seller.common.privacyPolicy")}
                  </Text>
                ) : (
                  part
                ),
              )}
          </Text>
        </Pressable>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Button title={ts("seller.common.save")} onPress={() => save.mutate()} loading={save.isPending} full />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { padding: gutter, gap: s(5) },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  agree: { flexDirection: "row", gap: s(3), alignItems: "flex-start", minHeight: 48 },
  box: { width: 22, height: 22, borderRadius: radius.sm, borderWidth: 1.5, borderColor: color.ink3, alignItems: "center", justifyContent: "center", marginTop: 1 },
  boxOn: { backgroundColor: color.navy, borderColor: color.navy },
  tick: { color: "#FFFFFF", fontSize: 14, lineHeight: 16 },
  link: { color: color.navy, textDecorationLine: "underline" },
});

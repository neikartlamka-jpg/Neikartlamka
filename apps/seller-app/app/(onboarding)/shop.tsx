import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { normalizeIndianMobile } from "@toumun/utils/phone";
import {
  SELLER_DISTRICT,
  SELLER_STATE,
  type DeliveryMode,
  type OnboardingState,
} from "@toumun/contracts";
import {
  Button,
  Field,
  Loading,
  Notice,
  RadioRow,
  Sheet,
  Text,
  gutter,
  s,
} from "@toumun/ui-native";
import { ts } from "@toumun/i18n/seller";
import { DeliveryAreaFields, deliveryAreaError } from "../../src/components/delivery-area-fields";
import { useAuth } from "../../src/lib/auth-context";
import { useLocalities, useOnboardingState } from "../../src/lib/queries";

export default function ShopForm() {
  const router = useRouter();
  const { api } = useAuth();
  const queryClient = useQueryClient();
  const onboarding = useOnboardingState();
  const localities = useLocalities();
  const existing = onboarding.data?.shop;

  const [name, setName] = useState(existing?.name ?? "");
  const [tagline, setTagline] = useState(existing?.tagline ?? "");
  const [ownerName, setOwnerName] = useState(existing?.ownerName ?? "");
  const [contactEmail, setContactEmail] = useState(existing?.contactEmail ?? "");
  const [phone, setPhone] = useState(existing?.phone?.replace(/^\+91/, "") ?? "");
  const [line1, setLine1] = useState(existing?.line1 ?? "");
  const [localityId, setLocalityId] = useState<string | null>(existing?.localityId ?? null);
  const [localityName, setLocalityName] = useState(existing?.locality ?? "");
  const [deliveryRadiusM, setDeliveryRadiusM] = useState(String(existing?.deliveryRadiusM ?? 3000));
  const [prepMinutes, setPrepMinutes] = useState(String(existing?.prepMinutes ?? 30));
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode>(
    existing?.deliveryMode ?? "radius",
  );
  const [deliveryPincodes, setDeliveryPincodes] = useState<string[]>(
    existing?.deliveryPincodes ?? [],
  );
  const [deliveryZones, setDeliveryZones] = useState<string[]>(existing?.deliveryLocalities ?? []);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => {
      const e164 = normalizeIndianMobile(phone);
      if (!e164) throw new Error("phone");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.trim())) throw new Error("email");
      if (!localityId) throw new Error("locality");
      const areaError = deliveryAreaError(deliveryMode, deliveryPincodes, deliveryZones);
      if (areaError) throw new Error(`area:${areaError}`);
      return api.onboarding.saveShop({
        name: name.trim(),
        tagline: tagline.trim() || undefined,
        ownerName: ownerName.trim(),
        phone: e164,
        contactEmail: contactEmail.trim().toLowerCase(),
        line1: line1.trim(),
        localityId,
        deliveryRadiusM: Number(deliveryRadiusM) || 0,
        prepMinutes: Number(prepMinutes) || 0,
        deliveryMode,
        deliveryPincodes: deliveryMode === "pincodes" ? deliveryPincodes : [],
        deliveryLocalities: deliveryMode === "zones" ? deliveryZones : [],
      });
    },
    onSuccess: (next: OnboardingState) => {
      queryClient.setQueryData(["onboarding", "state"], next);
      router.back();
    },
    onError: (e) => {
      if (e instanceof Error && e.message === "phone")
        setError(ts("seller.onboarding.errPhoneApp"));
      else if (e instanceof Error && e.message === "email")
        setError(ts("seller.onboarding.errEmail"));
      else if (e instanceof Error && e.message === "locality") setError(ts("seller.onboarding.errLocalityApp"));
      else if (e instanceof Error && e.message.startsWith("area:")) setError(e.message.slice(5));
      else setError(ts("seller.onboarding.errCheckDetails"));
    },
  });

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Field label={ts("seller.onboarding.shopName")} value={name} onChangeText={setName} autoCapitalize="words" />
        <Field label={ts("seller.onboarding.taglineOptional")} value={tagline} onChangeText={setTagline} />
        <Field
          label={ts("seller.onboarding.ownerFullName")}
          value={ownerName}
          onChangeText={setOwnerName}
          autoCapitalize="words"
        />
        <Field
          label={ts("seller.onboarding.shopPhone")}
          prefix="+91"
          value={phone}
          onChangeText={(t) => setPhone(t.replace(/\D/g, "").slice(0, 10))}
          keyboardType="phone-pad"
          maxLength={10}
        />
        <Field
          label={ts("seller.onboarding.emailAddress")}
          help={ts("seller.onboarding.emailHintApp")}
          value={contactEmail}
          onChangeText={setContactEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
        />
        <Field label={ts("seller.onboarding.address")} value={line1} onChangeText={setLine1} autoCapitalize="words" />
        <View>
          <Text variant="label" style={styles.label}>
            {ts("seller.onboarding.locality")}
          </Text>
          <Button
            title={localityName || ts("seller.onboarding.chooseLocality")}
            variant="secondary"
            onPress={() => setPickerOpen(true)}
            full
          />
        </View>
        <Field
          label={ts("seller.onboarding.district")}
          value={SELLER_DISTRICT}
          editable={false}
          help={ts("seller.onboarding.districtHint")}
        />
        <Field label={ts("seller.onboarding.state")} value={SELLER_STATE} editable={false} />
        <DeliveryAreaFields
          mode={deliveryMode}
          onModeChange={setDeliveryMode}
          pincodes={deliveryPincodes}
          onPincodesChange={setDeliveryPincodes}
          zones={deliveryZones}
          onZonesChange={setDeliveryZones}
          zoneOptions={(localities.data ?? []).filter((l) => l.serviceable).map((l) => l.name)}
          zonesLoading={localities.isPending}
          radiusField={
            <Field
              label={ts("seller.onboarding.radiusMetres")}
              value={deliveryRadiusM}
              onChangeText={(t) => setDeliveryRadiusM(t.replace(/\D/g, ""))}
              keyboardType="number-pad"
            />
          }
        />
        <Field
          label={ts("seller.onboarding.prepTimeMinutes")}
          value={prepMinutes}
          onChangeText={(t) => setPrepMinutes(t.replace(/\D/g, ""))}
          keyboardType="number-pad"
        />
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Button title={ts("seller.common.save")} onPress={() => save.mutate()} loading={save.isPending} full />
      </ScrollView>

      <Sheet visible={pickerOpen} title={ts("seller.onboarding.chooseLocality")} onClose={() => setPickerOpen(false)}>
        {localities.isPending ? (
          <Loading />
        ) : localities.isError ? (
          <Notice tone="danger">{ts("seller.onboarding.localitiesFailed")}</Notice>
        ) : (
          localities.data.map((l) => (
            <RadioRow
              key={l.id}
              label={l.name}
              note={l.pincode}
              selected={localityId === l.id}
              onPress={() => {
                setLocalityId(l.id);
                setLocalityName(l.name);
                setPickerOpen(false);
              }}
            />
          ))
        )}
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { padding: gutter, gap: s(5) },
  label: { marginBottom: 6 },
});

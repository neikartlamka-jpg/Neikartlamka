import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Redirect, Stack } from "expo-router";
import { Camera } from "phosphor-react-native/src/icons/Camera";
import { Storefront } from "phosphor-react-native/src/icons/Storefront";
import { formatINR } from "@toumun/utils/money";
import { normalizeIndianMobile } from "@toumun/utils/phone";
import { Button, Card, ErrorState, Field, KeyValue, Loading, Notice, Text, color, fontFamily, gutter, radius, s } from "@toumun/ui-native";
import { mediaUrl } from "../src/lib/api";
import { useAuth } from "../src/lib/auth-context";
import { UploadError, pickImages, uploadProductImage } from "../src/lib/upload";
import { useShopSettings, useStaffMe, useStore } from "../src/lib/queries";
import { ts } from "@toumun/i18n/seller";

type Draft = { tagline: string; story: string; whatsapp: string; cover: string | null; logo: string | null };
type Slot = "cover" | "logo";

export default function MyStoreScreen() {
  const insets = useSafeAreaInsets();
  const { api, token, me, loading } = useAuth();
  const queryClient = useQueryClient();
  // The owner or a staff member whose role includes shop settings.
  const staff = useStaffMe(!loading && Boolean(me));
  const allowed = staff.data?.permissions.includes("settings") ?? false;
  const active = !loading && allowed;
  const store = useStore(active);
  const settings = useShopSettings(active);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [uploading, setUploading] = useState<Slot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const current = store.data;
  const state: Draft =
    draft ?? {
      tagline: current?.tagline ?? "",
      story: current?.story ?? "",
      whatsapp: current?.whatsappPhone?.replace(/^\+91/, "") ?? "",
      cover: current?.coverImageKey ?? null,
      logo: current?.logoKey ?? null,
    };

  function setField<K extends keyof Draft>(key: K, value: Draft[K]) {
    setSaved(false);
    setDraft({ ...state, [key]: value });
  }

  async function pick(slot: Slot) {
    if (!token) return;
    setError(null);
    setSaved(false);
    try {
      const picked = await pickImages(1);
      const asset = picked?.[0];
      if (!asset) return;
      setUploading(slot);
      const key = await uploadProductImage(asset, token);
      setField(slot, key);
    } catch (e) {
      setError(e instanceof UploadError ? e.message : ts("seller.store.uploadFailed"));
    } finally {
      setUploading(null);
    }
  }

  const save = useMutation({
    mutationFn: () => {
      const raw = state.whatsapp.trim();
      const whatsappPhone = raw ? normalizeIndianMobile(raw) : null;
      if (raw && !whatsappPhone) throw new Error("phone");
      return api.store.update({
        tagline: state.tagline.trim() || null,
        story: state.story.trim() || null,
        whatsappPhone,
        coverImageKey: state.cover,
        logoKey: state.logo,
      });
    },
    onMutate: () => {
      setError(null);
      setPhoneError(null);
      setSaved(false);
    },
    onSuccess: (next) => {
      queryClient.setQueryData(["store", "get"], next);
      void queryClient.invalidateQueries({ queryKey: ["onboarding", "settings"] });
      void queryClient.invalidateQueries({ queryKey: ["seller", "home"] });
      setDraft(null);
      setSaved(true);
    },
    onError: (e) => {
      if (e instanceof Error && e.message === "phone") setPhoneError(ts("seller.store.phoneInvalidOptional"));
      else setError(ts("seller.store.saveFailed"));
    },
  });

  if (loading || staff.isPending) return <Loading label={ts("seller.common.loading")} />;
  if (!me || !allowed) return <Redirect href="/" />;
  if (store.isPending) return <Loading label={ts("seller.store.loadingStore")} />;
  if (store.isError || !current) return <ErrorState message={ts("seller.store.loadFailed")} onRetry={() => void store.refetch()} />;

  const fee = settings.data;

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Stack.Screen
        options={{
          headerShown: true,
          title: ts("seller.store.myStore"),
          headerShadowVisible: false,
          headerStyle: { backgroundColor: color.canvas },
          headerTitleStyle: { fontFamily: fontFamily.semibold, fontSize: 18, color: color.ink },
          headerTintColor: color.navy,
        }}
      />
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: gutter + insets.bottom }]} keyboardShouldPersistTaps="handled">
        <Field label={ts("seller.store.shopName")} value={current.name} editable={false} help={ts("seller.store.shopNameHelp")} />

        <View style={styles.section}>
          <Text variant="label">{ts("seller.store.coverPhoto")}</Text>
          <Text variant="bodySm" tone="ink3">
            {ts("seller.store.coverHint")}
          </Text>
          <View style={styles.cover}>
            {state.cover ? (
              <Image source={{ uri: mediaUrl(state.cover, 800) }} style={styles.fill} contentFit="cover" accessibilityLabel={ts("seller.store.coverAlt")} />
            ) : (
              <Storefront size={36} color={color.ink3} weight="duotone" />
            )}
          </View>
          <Button
            title={uploading === "cover" ? ts("seller.store.uploading") : state.cover ? ts("seller.store.changeCover") : ts("seller.store.addCover")}
            variant="secondary"
            icon={<Camera size={20} color={color.navy} />}
            loading={uploading === "cover"}
            disabled={uploading !== null}
            onPress={() => void pick("cover")}
            full
          />
        </View>

        <View style={styles.section}>
          <Text variant="label">{ts("seller.store.shopLogo")}</Text>
          <Text variant="bodySm" tone="ink3">
            {ts("seller.store.logoHint")}
          </Text>
          <View style={styles.logoRow}>
            <View style={styles.logo}>
              {state.logo ? (
                <Image source={{ uri: mediaUrl(state.logo, 400) }} style={styles.fill} contentFit="cover" accessibilityLabel={ts("seller.store.logoAlt")} />
              ) : (
                <Storefront size={28} color={color.ink3} />
              )}
            </View>
            <View style={styles.logoActions}>
              <Button
                title={uploading === "logo" ? ts("seller.store.uploading") : state.logo ? ts("seller.store.changeLogo") : ts("seller.store.addLogo")}
                variant="secondary"
                icon={<Camera size={20} color={color.navy} />}
                loading={uploading === "logo"}
                disabled={uploading !== null}
                onPress={() => void pick("logo")}
                full
              />
              {state.logo ? <Button title={ts("seller.store.removeLogo")} variant="ghost" disabled={uploading !== null} onPress={() => setField("logo", null)} full /> : null}
            </View>
          </View>
        </View>

        <Field label={ts("seller.settings.taglineShort")} value={state.tagline} onChangeText={(t) => setField("tagline", t)} maxLength={120} help={ts("seller.store.taglineHelp", { length: state.tagline.length })} />
        <Field
          label={ts("seller.settings.storyShort")}
          value={state.story}
          onChangeText={(t) => setField("story", t)}
          multiline
          maxLength={1200}
          style={styles.story}
          textAlignVertical="top"
          help={ts("seller.store.storyHelp", { length: state.story.length })}
        />
        <Field
          label={ts("seller.store.whatsappOptional")}
          prefix="+91"
          value={state.whatsapp}
          onChangeText={(t) => {
            setPhoneError(null);
            setField("whatsapp", t.replace(/\D/g, "").slice(0, 10));
          }}
          keyboardType="phone-pad"
          maxLength={10}
          error={phoneError}
          help={ts("seller.store.whatsappHelp")}
        />

        <Card style={styles.card}>
          <Text variant="h3">{ts("seller.store.deliveryCharges")}</Text>
          {fee ? (
            <>
              <KeyValue label={ts("seller.store.deliveryFee")} value={formatINR(fee.deliveryFeePaise)} />
              <KeyValue label={ts("seller.store.freeAbove")} value={fee.freeDeliveryAbovePaise != null ? formatINR(fee.freeDeliveryAbovePaise) : ts("seller.store.notOffered")} />
            </>
          ) : settings.isError ? (
            <Text variant="bodySm" tone="ink3">
              {ts("seller.store.chargesLoadFailed")}
            </Text>
          ) : (
            <Loading label={ts("seller.store.loadingCharges")} />
          )}
          <Text variant="caption" tone="ink3">
            {fee?.deliveryFeeVariesByZone
              ? ts("seller.store.chargesByZone")
              : ts("seller.store.chargesSet")}
          </Text>
        </Card>

        {saved ? <Notice tone="success">{ts("seller.store.saved")}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Button title={ts("seller.store.saveStore")} onPress={() => save.mutate()} loading={save.isPending} disabled={uploading !== null} full />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { padding: gutter, gap: s(5) },
  section: { gap: s(2) },
  cover: {
    aspectRatio: 3,
    width: "100%",
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.sunken,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  fill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  logoRow: { flexDirection: "row", alignItems: "center", gap: 16 },
  logo: {
    width: 80,
    height: 80,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.sunken,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  logoActions: { flex: 1, gap: s(1) },
  story: { minHeight: 120 },
  card: { gap: s(2) },
});

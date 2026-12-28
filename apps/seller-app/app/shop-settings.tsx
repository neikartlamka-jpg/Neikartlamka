import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Redirect, Stack, useRouter } from "expo-router";
import { WEEK_DAYS, type DeliveryMode, type OpeningHours } from "@toumun/contracts";
import { normalizeIndianMobile } from "@toumun/utils/phone";
import {
  Button,
  Chip,
  ErrorState,
  Field,
  Loading,
  Notice,
  RadioRow,
  Text,
  color,
  fontFamily,
  gutter,
  s,
} from "@toumun/ui-native";
import { useAuth } from "../src/lib/auth-context";
import { useLocalities, useShopSettings, useStaffMe } from "../src/lib/queries";
import { ts } from "@toumun/i18n/seller";

const MODES: { value: DeliveryMode; label: string; note: string }[] = [
  {
    value: "radius",
    label: ts("seller.settings.modeRadius"),
    note: ts("seller.settings.modeRadiusNote"),
  },
  {
    value: "pincodes",
    label: ts("seller.settings.modePincodes"),
    note: ts("seller.settings.modePincodesNote"),
  },
  {
    value: "zones",
    label: ts("seller.settings.modeZones"),
    note: ts("seller.settings.modeZonesNoteApp"),
  },
];

const DAY_LABEL: Record<(typeof WEEK_DAYS)[number], string> = {
  mon: ts("seller.settings.dayShortMon"),
  tue: ts("seller.settings.dayShortTue"),
  wed: ts("seller.settings.dayShortWed"),
  thu: ts("seller.settings.dayShortThu"),
  fri: ts("seller.settings.dayShortFri"),
  sat: ts("seller.settings.dayShortSat"),
  sun: ts("seller.settings.dayShortSun"),
};

type DayDraft = { open: boolean; from: string; to: string };

function toDrafts(hours: OpeningHours): Record<(typeof WEEK_DAYS)[number], DayDraft> {
  const out = {} as Record<(typeof WEEK_DAYS)[number], DayDraft>;
  for (const day of WEEK_DAYS) {
    const h = hours[day];
    out[day] = h
      ? { open: true, from: h[0], to: h[1] }
      : { open: false, from: "09:00", to: "21:00" };
  }
  return out;
}

export default function ShopSettingsScreen() {
  const router = useRouter();
  const { api, me, loading } = useAuth();
  const queryClient = useQueryClient();
  // The owner or a staff member whose role includes shop settings.
  const staff = useStaffMe(!loading && Boolean(me));
  const allowed = staff.data?.permissions.includes("settings") ?? false;
  const settings = useShopSettings(!loading && allowed);

  const [draft, setDraft] = useState<{
    tagline: string;
    story: string;
    phone: string;
    prepMinutes: string;
    deliveryRadiusM: string;
    minOrder: string;
    hours: Record<(typeof WEEK_DAYS)[number], DayDraft>;
    deliveryMode: DeliveryMode;
    pincodes: string[];
    zones: string[];
  } | null>(null);
  const [pinDraft, setPinDraft] = useState("");
  const localities = useLocalities(!loading && allowed);
  const [error, setError] = useState<string | null>(null);

  const current = settings.data;
  const state = draft ?? {
    tagline: current?.tagline ?? "",
    story: current?.story ?? "",
    phone: current?.phone.replace(/^\+91/, "") ?? "",
    prepMinutes: current ? String(current.prepMinutes) : "",
    deliveryRadiusM: current ? String(current.deliveryRadiusM) : "",
    minOrder: current ? String(current.minOrderPaise / 100) : "",
    hours: current
      ? toDrafts(current.openingHours)
      : toDrafts({ mon: null, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null }),
    deliveryMode: current?.deliveryMode ?? "radius",
    pincodes: current?.deliveryPincodes ?? [],
    zones: current?.deliveryLocalities ?? [],
  };
  const zoneOptions = [
    ...new Set([
      ...(localities.data ?? []).filter((l) => l.serviceable).map((l) => l.name),
      ...state.zones,
    ]),
  ].sort((a, b) => a.localeCompare(b));

  function addPincode() {
    const pin = pinDraft.replace(/\D/g, "");
    if (!/^[1-9]\d{5}$/.test(pin)) return setError(ts("seller.settings.pinInvalid"));
    setError(null);
    setPinDraft("");
    if (!state.pincodes.includes(pin)) setField("pincodes", [...state.pincodes, pin]);
  }

  function setField<K extends keyof NonNullable<typeof draft>>(
    key: K,
    value: NonNullable<typeof draft>[K],
  ) {
    setDraft({ ...state, [key]: value });
  }

  function setDay(day: (typeof WEEK_DAYS)[number], patch: Partial<DayDraft>) {
    setDraft({ ...state, hours: { ...state.hours, [day]: { ...state.hours[day], ...patch } } });
  }

  const save = useMutation({
    mutationFn: () => {
      const e164 = normalizeIndianMobile(state.phone);
      if (!e164) throw new Error("phone");
      if (state.deliveryMode === "pincodes" && state.pincodes.length === 0)
        throw new Error("pincodes");
      if (state.deliveryMode === "zones" && state.zones.length === 0) throw new Error("zones");
      const openingHours = {} as OpeningHours;
      for (const day of WEEK_DAYS) {
        const d = state.hours[day];
        openingHours[day] = d.open ? [d.from, d.to] : null;
      }
      return api.onboarding.updateSettings({
        tagline: state.tagline.trim() || null,
        story: state.story.trim() || null,
        phone: e164,
        prepMinutes: Number(state.prepMinutes) || 0,
        deliveryRadiusM: Number(state.deliveryRadiusM) || 0,
        minOrderPaise: Math.round(Number(state.minOrder) * 100) || 0,
        openingHours,
        deliveryMode: state.deliveryMode,
        deliveryPincodes: state.pincodes,
        deliveryLocalities: state.zones,
      });
    },
    onSuccess: (next) => {
      setError(null);
      queryClient.setQueryData(["onboarding", "settings"], next);
      router.back();
    },
    onError: (e) => {
      const known: Record<string, string> = {
        phone: ts("seller.settings.phoneInvalid"),
        pincodes: ts("seller.settings.pincodeRequired"),
        zones: ts("seller.settings.localityRequired"),
      };
      setError(
        (e instanceof Error && known[e.message]) || ts("seller.settings.checkDetails"),
      );
    },
  });

  if (loading || staff.isPending) return <Loading label={ts("seller.common.loading")} />;
  if (!me || !allowed) return <Redirect href="/" />;
  if (settings.isPending) return <Loading label={ts("seller.settings.loadingSettings")} />;
  if (settings.isError || !current)
    return (
      <ErrorState
        message={ts("seller.settings.loadFailed")}
        onRetry={() => void settings.refetch()}
      />
    );

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Stack.Screen
        options={{
          headerShown: true,
          title: ts("seller.nav.shopSettings"),
          headerShadowVisible: false,
          headerStyle: { backgroundColor: color.canvas },
          headerTitleStyle: { fontFamily: fontFamily.semibold, fontSize: 18, color: color.ink },
          headerTintColor: color.navy,
        }}
      />
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <Field
          label={ts("seller.settings.taglineShort")}
          value={state.tagline}
          onChangeText={(t) => setField("tagline", t)}
          maxLength={120}
        />
        <Field
          label={ts("seller.settings.storyShort")}
          value={state.story}
          onChangeText={(t) => setField("story", t)}
          multiline
          maxLength={1200}
        />
        <Field
          label={ts("seller.settings.shopPhone")}
          prefix="+91"
          value={state.phone}
          onChangeText={(t) => setField("phone", t.replace(/\D/g, "").slice(0, 10))}
          keyboardType="phone-pad"
          maxLength={10}
        />
        <Field
          label={ts("seller.settings.prepShort")}
          value={state.prepMinutes}
          onChangeText={(t) => setField("prepMinutes", t.replace(/\D/g, ""))}
          keyboardType="number-pad"
        />

        <View style={styles.group}>
          <Text variant="h3">{ts("seller.settings.whereDeliver")}</Text>
          <Text tone="ink2">
            {ts("seller.settings.outsideAreaApp")}
          </Text>
          {MODES.map((m) => (
            <RadioRow
              key={m.value}
              label={m.label}
              note={m.note}
              selected={state.deliveryMode === m.value}
              onPress={() => setField("deliveryMode", m.value)}
            />
          ))}
          {state.deliveryMode === "radius" ? (
            <Field
              label={ts("seller.settings.radiusShort")}
              value={state.deliveryRadiusM}
              onChangeText={(t) => setField("deliveryRadiusM", t.replace(/\D/g, ""))}
              keyboardType="number-pad"
            />
          ) : null}
          {state.deliveryMode === "pincodes" ? (
            <>
              <View style={styles.pinRow}>
                <Field
                  label={ts("seller.settings.addPincode")}
                  value={pinDraft}
                  onChangeText={(t) => setPinDraft(t.replace(/\D/g, "").slice(0, 6))}
                  keyboardType="number-pad"
                  maxLength={6}
                  containerStyle={styles.flex}
                  onSubmitEditing={addPincode}
                />
                <Button
                  title={ts("seller.common.add")}
                  variant="secondary"
                  onPress={addPincode}
                  disabled={state.pincodes.length >= 50}
                />
              </View>
              {state.pincodes.length ? (
                <View style={styles.chips}>
                  {state.pincodes.map((pin) => (
                    <Chip
                      key={pin}
                      label={`${pin}  ×`}
                      accessibilityLabel={ts("seller.settings.removePincode", { pin })}
                      selected
                      onPress={() =>
                        setField(
                          "pincodes",
                          state.pincodes.filter((x) => x !== pin),
                        )
                      }
                    />
                  ))}
                </View>
              ) : (
                <Text tone="ink3">{ts("seller.settings.noPincodes")}</Text>
              )}
            </>
          ) : null}
          {state.deliveryMode === "zones" ? (
            localities.isPending ? (
              <Loading label={ts("seller.settings.loadingLocalities")} />
            ) : (
              <View style={styles.chips}>
                {zoneOptions.map((name) => {
                  const on = state.zones.includes(name);
                  return (
                    <Chip
                      key={name}
                      label={name}
                      selected={on}
                      onPress={() =>
                        setField(
                          "zones",
                          on ? state.zones.filter((x) => x !== name) : [...state.zones, name],
                        )
                      }
                    />
                  );
                })}
              </View>
            )
          ) : null}
        </View>
        <Field
          label={ts("seller.settings.minOrderShort")}
          value={state.minOrder}
          onChangeText={(t) => setField("minOrder", t)}
          keyboardType="decimal-pad"
        />

        <Text variant="h3">{ts("seller.settings.openingHours")}</Text>
        {WEEK_DAYS.map((day) => {
          const d = state.hours[day];
          return (
            <View key={day} style={styles.dayRow}>
              <Chip
                label={DAY_LABEL[day]}
                selected={d.open}
                onPress={() => setDay(day, { open: !d.open })}
              />
              {d.open ? (
                <View style={styles.dayTimes}>
                  <Field
                    label={ts("seller.settings.from")}
                    value={d.from}
                    onChangeText={(t) => setDay(day, { from: t })}
                    containerStyle={styles.flex}
                  />
                  <Field
                    label={ts("seller.settings.to")}
                    value={d.to}
                    onChangeText={(t) => setDay(day, { to: t })}
                    containerStyle={styles.flex}
                  />
                </View>
              ) : (
                <Text tone="ink3" style={styles.flex}>
                  {ts("seller.shell.closed")}
                </Text>
              )}
            </View>
          );
        })}

        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Button
          title={ts("seller.settings.saveSettings")}
          onPress={() => save.mutate()}
          loading={save.isPending}
          full
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { padding: gutter, gap: s(5) },
  dayRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  dayTimes: { flexDirection: "row", gap: 8, flex: 1 },
  group: { gap: s(3) },
  pinRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});

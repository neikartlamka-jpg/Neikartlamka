import { useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import type { DeliveryMode } from "@toumun/contracts";
import { deliveryAreaProblem, normalisePincode } from "@toumun/domain";
import { ts } from "@toumun/i18n/seller";
import { Button, Chip, Field, Loading, Notice, RadioRow, Text, s } from "@toumun/ui-native";

const MODES: { value: DeliveryMode; label: string; note: string }[] = [
  {
    value: "radius",
    label: ts("seller.delivery.mode.radius"),
    note: ts("seller.delivery.mode.radiusNote"),
  },
  {
    value: "pincodes",
    label: ts("seller.delivery.mode.pincodes"),
    note: ts("seller.delivery.mode.pincodesNote"),
  },
  {
    value: "zones",
    label: ts("seller.delivery.mode.zones"),
    note: ts("seller.delivery.mode.zonesNoteApp"),
  },
];

/** Checks the chosen area before saving; null when it is fine. */
export function deliveryAreaError(mode: DeliveryMode, pincodes: string[], zones: string[]) {
  const problem = deliveryAreaProblem(mode, pincodes, zones);
  if (problem === "noPincode") return ts("seller.delivery.errNoPincode");
  if (problem === "noZone") return ts("seller.delivery.errNoZone");
  return null;
}

/**
 * "Where you deliver" for onboarding: a distance, chosen pincodes or chosen localities,
 * the same choices as Shop settings. `radiusField` is shown when "Within a distance" is picked.
 */
export function DeliveryAreaFields({
  mode,
  onModeChange,
  pincodes,
  onPincodesChange,
  zones,
  onZonesChange,
  zoneOptions,
  zonesLoading,
  radiusField,
}: {
  mode: DeliveryMode;
  onModeChange: (m: DeliveryMode) => void;
  pincodes: string[];
  onPincodesChange: (p: string[]) => void;
  zones: string[];
  onZonesChange: (z: string[]) => void;
  /** Locality names customers pick at checkout. */
  zoneOptions: string[];
  zonesLoading?: boolean;
  radiusField: ReactNode;
}) {
  const [pinDraft, setPinDraft] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
  const options = [...new Set([...zoneOptions, ...zones])].sort((a, b) => a.localeCompare(b));

  function addPincode() {
    const pin = normalisePincode(pinDraft);
    if (!pin) return setPinError(ts("seller.delivery.pinFormat"));
    setPinError(null);
    setPinDraft("");
    if (!pincodes.includes(pin)) onPincodesChange([...pincodes, pin]);
  }

  return (
    <View style={styles.group}>
      <Text variant="h3">{ts("seller.delivery.whereYouDeliver")}</Text>
      <Text tone="ink2">{ts("seller.delivery.outsideAreaNoteApp")}</Text>
      {MODES.map((m) => (
        <RadioRow
          key={m.value}
          label={m.label}
          note={m.note}
          selected={mode === m.value}
          onPress={() => onModeChange(m.value)}
        />
      ))}
      {mode === "radius" ? radiusField : null}
      {mode === "pincodes" ? (
        <>
          <View style={styles.pinRow}>
            <Field
              label={ts("seller.delivery.addPincode")}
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
              disabled={pincodes.length >= 50}
            />
          </View>
          {pinError ? <Notice tone="danger">{pinError}</Notice> : null}
          {pincodes.length ? (
            <View style={styles.chips}>
              {pincodes.map((pin) => (
                <Chip
                  key={pin}
                  label={`${pin}  ×`}
                  accessibilityLabel={ts("seller.delivery.removePincode", { pin })}
                  selected
                  onPress={() => onPincodesChange(pincodes.filter((x) => x !== pin))}
                />
              ))}
            </View>
          ) : (
            <Text tone="ink3">{ts("seller.delivery.noPincodes")}</Text>
          )}
        </>
      ) : null}
      {mode === "zones" ? (
        zonesLoading ? (
          <Loading label={ts("seller.delivery.loadingLocalities")} />
        ) : (
          <View style={styles.chips}>
            {options.map((name) => {
              const on = zones.includes(name);
              return (
                <Chip
                  key={name}
                  label={name}
                  selected={on}
                  onPress={() =>
                    onZonesChange(on ? zones.filter((x) => x !== name) : [...zones, name])
                  }
                />
              );
            })}
          </View>
        )
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  group: { gap: s(3) },
  pinRow: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});

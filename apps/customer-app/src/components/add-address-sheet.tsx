import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Address, Me } from "@toumun/contracts";
import { useAppT as useT } from "@toumun/i18n/app";
import { Button, Field, LocalityPicker, Sheet, Text, type LocalityOption } from "@toumun/ui-native";
import { useState } from "react";
import { Pressable } from "react-native";
import { useApi } from "../lib/api";
import { errorMessage } from "../lib/errors";

export function AddAddressSheet({
  visible,
  localities,
  onClose,
  me,
  onSaved,
}: {
  visible: boolean;
  localities: LocalityOption[];
  onClose: () => void;
  me: Me | null;
  onSaved?: (address: Address) => void;
}) {
  const t = useT();
  const api = useApi();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState(() => t("app.address.defaultLabel"));
  const [name, setName] = useState(me?.name ?? "");
  const [phoneDigits, setPhoneDigits] = useState((me?.phone ?? "").replace(/^\+91/, ""));
  const [line1, setLine1] = useState("");
  const [line2, setLine2] = useState("");
  const [landmark, setLandmark] = useState("");
  const [localityId, setLocalityId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setLabel(t("app.address.defaultLabel"));
    setName(me?.name ?? "");
    setPhoneDigits((me?.phone ?? "").replace(/^\+91/, ""));
    setLine1("");
    setLine2("");
    setLandmark("");
    setLocalityId(null);
    setError(null);
  }

  const mutation = useMutation({
    mutationFn: () =>
      api.account.addAddress({
        label,
        name,
        phone: `+91${phoneDigits}`,
        line1,
        line2: line2 || undefined,
        landmark: landmark.trim(),
        localityId: localityId ?? "",
        makeDefault: true,
      }),
    onSuccess: (address) => {
      queryClient.invalidateQueries({ queryKey: ["account.addresses"] });
      onSaved?.(address);
      reset();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const selectedLocality = localities.find((l) => l.id === localityId);
  const canSave = name.trim().length >= 2 && phoneDigits.length === 10 && line1.trim().length >= 3 && landmark.trim().length >= 3 && Boolean(localityId);

  return (
    <Sheet
      visible={visible}
      title={t("app.address.addTitle")}
      onClose={() => {
        reset();
        onClose();
      }}
      footer={<Button title={t("app.address.save")} full loading={mutation.isPending} disabled={!canSave} onPress={() => mutation.mutate()} />}
    >
      <Field label={t("app.address.label")} value={label} onChangeText={setLabel} placeholder={t("app.address.labelPlaceholder")} />
      <Field label={t("app.address.fullName")} value={name} onChangeText={setName} />
      <Field label={t("app.address.phone")} prefix="+91" value={phoneDigits} onChangeText={(v) => setPhoneDigits(v.replace(/\D/g, "").slice(0, 10))} keyboardType="phone-pad" maxLength={10} />
      <Field label={t("app.address.line1")} value={line1} onChangeText={setLine1} />
      <Field label={t("app.address.line2")} value={line2} onChangeText={setLine2} />
      <Field label={t("app.address.landmark")} value={landmark} onChangeText={setLandmark} placeholder={t("app.address.landmarkPlaceholder")} />
      {landmark.length > 0 && landmark.trim().length < 3 ? (
        <Text variant="caption" tone="danger">
          {t("app.address.landmarkHelp")}
        </Text>
      ) : null}
      <Pressable onPress={() => setPickerOpen(true)} accessibilityRole="button" accessibilityLabel={t("app.address.chooseArea")}>
        <Field label={t("app.address.area")} value={selectedLocality ? `${selectedLocality.name} (${selectedLocality.pincode})` : ""} placeholder={t("app.address.chooseArea")} editable={false} />
      </Pressable>
      {error ? (
        <Text variant="bodySm" tone="danger">
          {error}
        </Text>
      ) : null}
      <LocalityPicker visible={pickerOpen} localities={localities} selectedId={localityId} onSelect={setLocalityId} onClose={() => setPickerOpen(false)} />
    </Sheet>
  );
}

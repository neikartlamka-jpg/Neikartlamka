import { useState } from "react";
import { StyleSheet, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ts } from "@toumun/i18n/seller";
import { formatINR } from "@toumun/utils/money";
import {
  Button,
  Notice,
  OtpInput,
  RadioRow,
  Text,
  gutter,
  haptic,
  radius,
  s,
} from "@toumun/ui-native";
import { useRiderQueue } from "../../../src/lib/rider-queue";
import { useSensitiveScreen } from "../../../src/lib/screen-privacy";

type Photo = { uri: string; name: string; mime: string };

/** Takes the handover photo with the camera; falls back to the gallery if the camera isn't allowed. */
async function takePhoto(): Promise<Photo | null> {
  const cam = await ImagePicker.requestCameraPermissionsAsync();
  const result = cam.granted
    ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.6 })
    : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.6 });
  const asset = result.canceled ? null : result.assets[0];
  if (!asset) return null;
  return {
    uri: asset.uri,
    name: asset.fileName ?? `proof-${Date.now()}.jpg`,
    mime: asset.mimeType ?? "image/jpeg",
  };
}

export default function DeliverOrder() {
  useSensitiveScreen("delivery-code");
  const { sellerOrderId, subOrderNo, codAmountPaise } = useLocalSearchParams<{
    sellerOrderId: string;
    subOrderNo?: string;
    codAmountPaise?: string;
  }>();
  const router = useRouter();
  const { queue, offline } = useRiderQueue();
  const [otp, setOtp] = useState("");
  const [cashCollected, setCashCollected] = useState(false);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const codPaise = Number(codAmountPaise ?? 0);
  const isCod = codPaise > 0;
  const label = subOrderNo ?? ts("seller.rider.thisOrder");

  async function confirm() {
    if (!queue) return;
    if (isCod && !cashCollected)
      return setError(ts("seller.rider.collectInCashFirst", { amount: formatINR(codPaise) }));
    setBusy(true);
    setError(null);
    try {
      // Saved on the phone first; the server checks the code now, or on sync if there is no signal.
      const out = await queue.run({
        type: "deliver",
        sellerOrderId,
        subOrderNo: label,
        otp,
        cashCollected: isCod ? cashCollected : false,
      });
      if (out.kind === "refused") {
        queue.dismiss(out.id);
        setError(out.message);
        return;
      }
      if (photo) void queue.run({ type: "proof", sellerOrderId, subOrderNo: label, ...photo });
      haptic.success();
      router.back();
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.body}>
      <Text variant="h1">
        {subOrderNo
          ? ts("seller.rider.deliveringOrder", { orderNo: subOrderNo })
          : ts("seller.rider.confirmDelivery")}
      </Text>
      <Text tone="ink2">{ts("seller.rider.askForCode")}</Text>
      {offline ? (
        <Notice tone="warning">{ts("seller.rider.offlineDeliverNote")}</Notice>
      ) : null}
      {/* The customer reads this code out; it never comes by SMS to the rider's phone. */}
      <OtpInput length={4} value={otp} onChange={setOtp} autoFocus fromSms={false} />

      {isCod ? (
        <RadioRow
          label={ts("seller.rider.collectedInCash", { amount: formatINR(codPaise) })}
          selected={cashCollected}
          onPress={() => setCashCollected((v) => !v)}
        />
      ) : null}

      <View style={styles.photoRow}>
        {photo ? (
          <Image
            source={{ uri: photo.uri }}
            style={styles.thumb}
            contentFit="cover"
            accessibilityLabel={ts("seller.rider.deliveryPhoto")}
          />
        ) : null}
        <Button
          title={photo ? ts("seller.rider.retakePhoto") : ts("seller.rider.addDeliveryPhoto")}
          variant="secondary"
          size="sm"
          onPress={() => {
            takePhoto()
              .then((p) => p && setPhoto(p))
              .catch(() => setError(ts("seller.rider.cameraFailed")));
          }}
        />
      </View>

      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button
        title={offline ? ts("seller.rider.saveDeliveryOffline") : ts("seller.rider.confirmDelivery")}
        onPress={() => void confirm()}
        loading={busy}
        disabled={otp.length !== 4 || !queue}
        full
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, padding: gutter, gap: s(5) },
  photoRow: { flexDirection: "row", alignItems: "center", gap: s(3) },
  thumb: { width: 56, height: 56, borderRadius: radius.sm },
});

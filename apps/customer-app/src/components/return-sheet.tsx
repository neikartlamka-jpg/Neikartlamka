import { useMutation } from "@tanstack/react-query";
import type { OrderView, ReturnOffer } from "@toumun/contracts";
import { MAX_RETURN_PHOTOS } from "@toumun/domain";
import { useAppT as useT } from "@toumun/i18n/app";
import { formatDateTime } from "@toumun/utils/date";
import { Button, Chip, Field, Notice, Sheet, Text, color, s } from "@toumun/ui-native";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { ArrowCounterClockwise } from "phosphor-react-native/src/icons/ArrowCounterClockwise";
import { Camera } from "phosphor-react-native/src/icons/Camera";
import { Images } from "phosphor-react-native/src/icons/Images";
import { X } from "phosphor-react-native/src/icons/X";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { useApi } from "../lib/api";
import { API_URL } from "../lib/api-client-factory";
import { useAuth } from "../lib/auth-context";
import { errorMessage } from "../lib/errors";
import { tNow } from "../lib/i18n";

type SellerOrderView = OrderView["sellerOrders"][number];

/** The dashed "add a photo" tiles beside the thumbnails. */
const addTile = {
  width: 64,
  height: 64,
  borderRadius: 6,
  borderWidth: 1,
  borderStyle: "dashed",
  borderColor: color.ink3,
  alignItems: "center",
  justifyContent: "center",
  gap: 2,
} as const;

const photoSource = (id: string, token: string | null) => ({
  uri: `${API_URL}/returns/photo/${id}`,
  headers: token ? { Authorization: `Bearer ${token}` } : undefined,
});

/**
 * Return entry on one shop's part of an order (A9): the return's progress once asked, a quiet line when the
 * window has closed, otherwise the "Request a return" button.
 */
export function ReturnBlock({ so, onRequest }: { so: SellerOrderView; onRequest: () => void }) {
  const t = useT();
  const { token } = useAuth();
  const ret = so.return;
  if (ret) {
    return (
      <View
        accessibilityLiveRegion="polite"
        style={{
          gap: s(1),
          borderRadius: 8,
          padding: s(3),
          backgroundColor: ret.status === "rejected" ? color.dangerSubtle : color.navySubtle,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: s(2) }}>
          <ArrowCounterClockwise size={16} color={color.navy} />
          <Text variant="label">{t("app.return.status", { status: ret.statusLabel })}</Text>
        </View>
        <Text variant="bodySm" tone="ink2">
          {ret.note
            ? t("app.return.reasonWithNote", { reason: ret.reasonLabel, note: ret.note })
            : t("app.return.reason", { reason: ret.reasonLabel })}
        </Text>
        {ret.decisionNote ? (
          <Text variant="bodySm" tone="ink2">
            {ret.status === "rejected"
              ? t("app.return.rejectedNote", { note: ret.decisionNote })
              : ret.decisionNote}
          </Text>
        ) : null}
        {ret.photoIds.length ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2), marginTop: s(1) }}>
            {ret.photoIds.map((id, i) => (
              <Image
                key={id}
                source={photoSource(id, token)}
                accessibilityLabel={t("app.return.sentPhoto", { index: i + 1, total: ret.photoIds.length })}
                style={{ width: 56, height: 56, borderRadius: 6, backgroundColor: color.sunken }}
                contentFit="cover"
                cachePolicy="none"
              />
            ))}
          </View>
        ) : null}
      </View>
    );
  }
  const offer = so.returnOffer;
  if (!offer) return null;
  if (!offer.open)
    return (
      <Text variant="caption" tone="ink3">
        {offer.deadline
          ? t("app.return.windowClosed", { date: formatDateTime(offer.deadline) })
          : offer.rule}
      </Text>
    );
  return (
    <View style={{ gap: s(1) }}>
      <Button
        title={t("app.return.request")}
        variant="secondary"
        icon={<ArrowCounterClockwise size={16} color={color.ink} />}
        onPress={onRequest}
      />
      {offer.deadline ? (
        <Text variant="caption" tone="ink3">
          {t("app.return.openUntil", { date: formatDateTime(offer.deadline) })}
        </Text>
      ) : null}
    </View>
  );
}

type Picked = { key: string; uri: string; mediaId: string | null; error: string | null };

async function uploadPhoto(
  sellerOrderId: string,
  asset: ImagePicker.ImagePickerAsset,
  token: string | null,
): Promise<string> {
  const form = new FormData();
  form.append("sellerOrderId", sellerOrderId);
  if (Platform.OS === "web") {
    form.append("file", await (await fetch(asset.uri)).blob(), asset.fileName ?? "photo.jpg");
  } else {
    // React Native's FormData takes a { uri, name, type } file part.
    form.append("file", {
      uri: asset.uri,
      name: asset.fileName ?? "photo.jpg",
      type: asset.mimeType ?? "image/jpeg",
    } as unknown as Blob);
  }
  let res: Response;
  try {
    res = await fetch(`${API_URL}/upload/return-photo`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
  } catch {
    throw new Error(tNow()("app.return.uploadOffline"));
  }
  const json = (await res.json().catch(() => ({}))) as { mediaId?: string; message?: string };
  if (!res.ok || !json.mediaId)
    throw new Error(json.message ?? tNow()("app.return.uploadFailed"));
  return json.mediaId;
}

/** The return form: reason, a note, photos (required for second-hand), and a UPI ID for cash orders. */
export function ReturnSheet({
  target,
  onClose,
  onDone,
}: {
  target: SellerOrderView | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const offer = target?.returnOffer ?? null;
  return (
    <Sheet
      visible={Boolean(target && offer?.open)}
      title={t("app.return.request")}
      caption={target?.store.name}
      onClose={onClose}
    >
      {target && offer ? (
        <ReturnForm key={target.id} so={target} offer={offer} onClose={onClose} onDone={onDone} />
      ) : null}
    </Sheet>
  );
}

function ReturnForm({
  so,
  offer,
  onClose,
  onDone,
}: {
  so: SellerOrderView;
  offer: ReturnOffer;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useT();
  const api = useApi();
  const { token } = useAuth();
  const [reason, setReason] = useState<ReturnOffer["reasons"][number] | undefined>(
    offer.reasons[0],
  );
  const [note, setNote] = useState("");
  const [upi, setUpi] = useState("");
  const [photos, setPhotos] = useState<Picked[]>([]);
  const [error, setError] = useState<string | null>(null);
  const uploading = photos.some((p) => !p.mediaId && !p.error);
  const ready = photos.filter((p) => p.mediaId).map((p) => p.mediaId!);

  async function pick() {
    setError(null);
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      selectionLimit: MAX_RETURN_PHOTOS - photos.length,
      quality: 0.8,
    });
    if (res.canceled) return;
    await addAssets(res.assets);
  }

  /** Opens the camera for one photo of the problem. */
  async function shoot() {
    setError(null);
    if (Platform.OS !== "web") {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        setError(t("app.return.cameraDenied"));
        return;
      }
    }
    const res = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.8 });
    if (res.canceled) return;
    await addAssets(res.assets);
  }

  async function addAssets(assets: ImagePicker.ImagePickerAsset[]) {
    for (const asset of assets.slice(0, MAX_RETURN_PHOTOS - photos.length)) {
      const key = `${asset.uri}-${Math.random()}`;
      setPhotos((p) => [...p, { key, uri: asset.uri, mediaId: null, error: null }]);
      try {
        const mediaId = await uploadPhoto(so.id, asset, token);
        setPhotos((p) => p.map((x) => (x.key === key ? { ...x, mediaId } : x)));
      } catch (e) {
        setPhotos((p) => p.map((x) => (x.key === key ? { ...x, error: errorMessage(e) } : x)));
      }
    }
  }

  const mutation = useMutation({
    mutationFn: () =>
      api.orders.requestReturn({
        sellerOrderId: so.id,
        reasonCode: reason!,
        note: note.trim() || undefined,
        photoMediaIds: ready,
        refundUpi: offer.needsRefundUpi ? upi.trim() : undefined,
      }),
    onSuccess: () => {
      onDone();
      onClose();
    },
    onError: (e: unknown) => setError(errorMessage(e)),
  });

  const missing = !reason
    ? t("app.return.missingReason")
    : offer.photosRequired && ready.length === 0
      ? t("app.return.missingPhoto")
      : offer.needsRefundUpi && !upi.trim()
        ? t("app.return.missingUpi")
        : null;
  const photoError = photos.find((p) => p.error)?.error;

  return (
    <View style={{ gap: s(3) }}>
      <Text variant="bodySm" tone="ink2">
        {t("app.return.intro", { rule: offer.rule })}
      </Text>
      <Text variant="label">{t("app.return.whatWentWrong")}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
        {offer.reasons.map((r) => (
          <Chip
            key={r}
            label={t(`returnReason.${r}`)}
            selected={reason === r}
            onPress={() => setReason(r)}
          />
        ))}
      </View>
      <Field
        label={t("app.return.noteLabel")}
        value={note}
        onChangeText={setNote}
        maxLength={500}
        multiline
      />
      <Text variant="label">
        {offer.photosRequired ? t("app.return.photosRequired") : t("app.return.photosOptional")}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
        {photos.map((p, i) => (
          <View key={p.key}>
            <Image
              source={{ uri: p.uri }}
              accessibilityLabel={t(
                p.error
                  ? "app.return.photoFailed"
                  : p.mediaId
                    ? "app.return.photoSelected"
                    : "app.return.photoUploading",
                { index: i + 1, total: photos.length },
              )}
              style={{
                width: 64,
                height: 64,
                borderRadius: 6,
                opacity: p.mediaId || p.error ? 1 : 0.5,
                borderWidth: p.error ? 2 : 0,
                borderColor: color.danger,
              }}
              contentFit="cover"
            />
            <Pressable
              onPress={() => setPhotos((all) => all.filter((x) => x.key !== p.key))}
              accessibilityRole="button"
              accessibilityLabel={t("app.return.removePhoto", { index: i + 1 })}
              hitSlop={8}
              style={{
                position: "absolute",
                top: -6,
                right: -6,
                width: 22,
                height: 22,
                borderRadius: 11,
                backgroundColor: color.ink,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <X size={12} color={color.white} />
            </Pressable>
          </View>
        ))}
        {photos.length < MAX_RETURN_PHOTOS ? (
          <>
            <Pressable
              onPress={() => void shoot()}
              accessibilityRole="button"
              accessibilityLabel={t("app.return.takePhoto")}
              style={addTile}
            >
              <Camera size={22} color={color.ink2} />
              <Text variant="caption" tone="ink2">
                {t("app.return.camera")}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void pick()}
              accessibilityRole="button"
              accessibilityLabel={t("app.return.chooseGallery")}
              style={addTile}
            >
              <Images size={22} color={color.ink2} />
              <Text variant="caption" tone="ink2">
                {t("app.return.gallery")}
              </Text>
            </Pressable>
          </>
        ) : null}
      </View>
      {photoError ? (
        <Text variant="caption" tone="danger">
          {photoError}
        </Text>
      ) : null}
      {offer.needsRefundUpi ? (
        <Field
          label={t("app.return.upiLabel")}
          help={t("app.return.upiHelp")}
          value={upi}
          onChangeText={setUpi}
          placeholder="name@bank"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          maxLength={100}
        />
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Button
        title={t("app.return.send")}
        full
        loading={mutation.isPending}
        disabled={Boolean(missing) || uploading}
        accessibilityHint={missing ?? undefined}
        onPress={() => mutation.mutate()}
      />
      {missing && (photos.length > 0 || note) ? (
        <Text variant="caption" tone="ink3">
          {missing}
        </Text>
      ) : null}
    </View>
  );
}

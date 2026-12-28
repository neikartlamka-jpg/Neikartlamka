import { MAX_REVIEW_PHOTOS } from "@toumun/domain";
import { Text, color, s } from "@toumun/ui-native";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { Camera } from "phosphor-react-native/src/icons/Camera";
import { Images } from "phosphor-react-native/src/icons/Images";
import { X } from "phosphor-react-native/src/icons/X";
import { Platform, Pressable, View } from "react-native";
import { API_URL } from "../lib/api-client-factory";
import { useAuth } from "../lib/auth-context";
import { errorMessage } from "../lib/errors";
import { tNow } from "../lib/i18n";
import { useAppT as useT } from "@toumun/i18n/app";

/**
 * Review photos (iOS, Android and web). Uploaded to the API's private store as they're picked; public only once
 * the review shows, so a not-yet-public photo needs the author's token to load.
 */
export const reviewPhotoSource = (id: string, token?: string | null) => ({
  uri: `${API_URL}/reviews/photo/${id}`,
  headers: token ? { Authorization: `Bearer ${token}` } : undefined,
});

export type PickedReviewPhoto = {
  key: string;
  uri: string;
  mediaId: string | null;
  error: string | null;
};

export const reviewPhotoIds = (photos: PickedReviewPhoto[]) =>
  photos.filter((p) => p.mediaId).map((p) => p.mediaId!);
export const reviewPhotosUploading = (photos: PickedReviewPhoto[]) =>
  photos.some((p) => !p.mediaId && !p.error);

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

async function uploadReviewPhoto(
  orderItemId: string,
  asset: ImagePicker.ImagePickerAsset,
  token: string | null,
): Promise<string> {
  const form = new FormData();
  form.append("orderItemId", orderItemId);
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
    res = await fetch(`${API_URL}/upload/review-photo`, {
      method: "POST",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
  } catch {
    throw new Error(tNow()("app.reviews.photoOffline"));
  }
  const json = (await res.json().catch(() => ({}))) as { mediaId?: string; message?: string };
  if (!res.ok || !json.mediaId)
    throw new Error(json.message ?? tNow()("app.reviews.photoUploadFailed"));
  return json.mediaId;
}

/** "Add photos" for a review: camera or gallery, up to MAX_REVIEW_PHOTOS, with previews and remove. */
export function ReviewPhotoPicker({
  orderItemId,
  photos,
  onChange,
  onError,
}: {
  orderItemId: string;
  photos: PickedReviewPhoto[];
  onChange: (update: (all: PickedReviewPhoto[]) => PickedReviewPhoto[]) => void;
  onError: (message: string | null) => void;
}) {
  const t = useT();
  const { token } = useAuth();
  const room = MAX_REVIEW_PHOTOS - photos.length;

  async function addAssets(assets: ImagePicker.ImagePickerAsset[]) {
    for (const asset of assets.slice(0, room)) {
      const key = `${asset.uri}-${Math.random()}`;
      onChange((p) => [...p, { key, uri: asset.uri, mediaId: null, error: null }]);
      try {
        const mediaId = await uploadReviewPhoto(orderItemId, asset, token);
        onChange((p) => p.map((x) => (x.key === key ? { ...x, mediaId } : x)));
      } catch (e) {
        onChange((p) => p.map((x) => (x.key === key ? { ...x, error: errorMessage(e) } : x)));
      }
    }
  }

  async function pick() {
    onError(null);
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsMultipleSelection: true,
      selectionLimit: room,
      quality: 0.8,
    });
    if (!res.canceled) await addAssets(res.assets);
  }

  async function shoot() {
    onError(null);
    if (Platform.OS !== "web") {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        onError(t("app.reviews.cameraPermission"));
        return;
      }
    }
    const res = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.8 });
    if (!res.canceled) await addAssets(res.assets);
  }

  const photoError = photos.find((p) => p.error)?.error;
  return (
    <View style={{ gap: s(2) }}>
      <Text variant="label">{t("app.reviews.photosLabel", { max: MAX_REVIEW_PHOTOS })}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2) }}>
        {photos.map((p, i) => (
          <View key={p.key}>
            <Image
              source={{ uri: p.uri }}
              accessibilityLabel={t(
                p.error
                  ? "app.reviews.photoFailed"
                  : p.mediaId
                    ? "app.reviews.photoOf"
                    : "app.reviews.photoUploading",
                { n: i + 1, total: photos.length },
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
              onPress={() => onChange((all) => all.filter((x) => x.key !== p.key))}
              accessibilityRole="button"
              accessibilityLabel={t("app.reviews.removePhoto", { n: i + 1 })}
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
        {room > 0 ? (
          <>
            <Pressable
              onPress={() => void shoot()}
              accessibilityRole="button"
              accessibilityLabel={t("app.reviews.takePhoto")}
              style={addTile}
            >
              <Camera size={22} color={color.ink2} />
              <Text variant="caption" tone="ink2">
                {t("app.reviews.camera")}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void pick()}
              accessibilityRole="button"
              accessibilityLabel={t("app.reviews.chooseGallery")}
              style={addTile}
            >
              <Images size={22} color={color.ink2} />
              <Text variant="caption" tone="ink2">
                {t("app.reviews.gallery")}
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
    </View>
  );
}

/** Thumbnails under a published review on the product page. */
export function ReviewPhotoStrip({ ids, author }: { ids: string[]; author: string }) {
  const t = useT();
  if (!ids.length) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: s(2), marginTop: s(1) }}>
      {ids.map((id, i) => (
        <Image
          key={id}
          source={reviewPhotoSource(id)}
          accessibilityLabel={t("app.reviews.photoFrom", { n: i + 1, name: author })}
          style={{ width: 72, height: 72, borderRadius: 6, backgroundColor: color.sunken }}
          contentFit="cover"
          transition={150}
        />
      ))}
    </View>
  );
}

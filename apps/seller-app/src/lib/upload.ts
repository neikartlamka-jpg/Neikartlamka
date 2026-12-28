import * as ImagePicker from "expo-image-picker";
import { API_URL } from "./api";
import { ts } from "@toumun/i18n/seller";

export class UploadError extends Error {}

async function readMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { message?: string };
    return body.message ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * Opens the camera for one photo. Returns null if the seller backs out. Product photos are cropped square; evidence
 * photos (`crop: false`) are kept whole so nothing in the picture is lost.
 */
export async function takePhoto({
  crop = true,
  permissionMessage = ts("seller.products.cameraPermission"),
}: { crop?: boolean; permissionMessage?: string } = {}): Promise<ImagePicker.ImagePickerAsset | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) throw new UploadError(permissionMessage);
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ["images"],
    quality: 0.85,
    ...(crop ? { allowsEditing: true, aspect: [1, 1] as [number, number] } : {}),
  });
  if (result.canceled) return null;
  return result.assets[0] ?? null;
}

/**
 * Opens the gallery and returns picked images, or null if cancelled. The system photo picker needs no
 * permission (Android photo picker, iOS PHPicker), so the app never asks for the whole photo library and
 * the Android build carries no storage permission (app.config.ts blockedPermissions).
 */
export async function pickImages(limit: number): Promise<ImagePicker.ImagePickerAsset[] | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    quality: 0.85,
    allowsMultipleSelection: limit > 1,
    selectionLimit: limit,
  });
  if (result.canceled) return null;
  return result.assets.slice(0, limit);
}

/** Uploads one picked photo as a product image, returning the server's `u/<uuid>` key. */
export async function uploadProductImage(
  asset: ImagePicker.ImagePickerAsset,
  token: string,
): Promise<string> {
  const form = new FormData();
  const name = asset.fileName ?? `photo-${Date.now()}.jpg`;
  form.append("file", {
    uri: asset.uri,
    name,
    type: asset.mimeType ?? "image/jpeg",
  } as unknown as Blob);
  const res = await fetch(`${API_URL}/upload/image`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  if (!res.ok)
    throw new UploadError(await readMessage(res, ts("seller.products.photoUploadFailed")));
  const body = (await res.json()) as { key: string };
  return body.key;
}

/** Uploads one KYC paper (photo only, from the gallery) for the given document type. */
export async function uploadKycDoc(
  docType: string,
  asset: ImagePicker.ImagePickerAsset,
  token: string,
): Promise<void> {
  const form = new FormData();
  const name = asset.fileName ?? `doc-${Date.now()}.jpg`;
  form.append("docType", docType);
  form.append("file", {
    uri: asset.uri,
    name,
    type: asset.mimeType ?? "image/jpeg",
  } as unknown as Blob);
  const res = await fetch(`${API_URL}/upload/kyc`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  if (!res.ok)
    throw new UploadError(await readMessage(res, ts("seller.common.documentUploadFailed")));
}

/**
 * Uploads one evidence photo to a dispute (POST /upload/dispute-photo, the same route the seller website uses).
 * Returns the media id to send with the reply.
 */
export async function uploadDisputePhoto(
  ticketId: string,
  asset: ImagePicker.ImagePickerAsset,
  token: string,
): Promise<string> {
  const form = new FormData();
  form.append("ticketId", ticketId);
  form.append("file", {
    uri: asset.uri,
    name: asset.fileName ?? `evidence-${Date.now()}.jpg`,
    type: asset.mimeType ?? "image/jpeg",
  } as unknown as Blob);
  const res = await fetch(`${API_URL}/upload/dispute-photo`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  if (!res.ok) throw new UploadError(await readMessage(res, ts("seller.disputes.app.photoFailed")));
  const body = (await res.json()) as { mediaId: string };
  return body.mediaId;
}

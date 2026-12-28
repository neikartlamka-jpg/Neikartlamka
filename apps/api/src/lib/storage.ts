/**
 * Where product photos and seller papers are kept (STORAGE_DRIVER):
 * - local: MEDIA_DIR / KYC_DIR on this machine (development, single server).
 * - s3: any S3-compatible store (Cloudflare R2, AWS S3, MinIO), signed by hand with SigV4.
 *   Photos go to S3_BUCKET (public, behind MEDIA_PUBLIC_URL); papers go to S3_KYC_BUCKET, which must stay
 *   private: they are only ever streamed through the admin route (modules/admin/kyc-file.ts).
 */
import { createReadStream } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, normalize } from "node:path";
import { Readable } from "node:stream";
import { env } from "../env";
import { sha256Hex, signV4, uriEncode } from "./sigv4";

export const storageDriver = env.STORAGE_DRIVER;

type Area = "media" | "kyc" | "audit";

export interface StoredObject {
  body: ReadableStream;
  size: number | null;
}

function localPath(area: Area, key: string): string | null {
  const root = normalize(area === "media" ? env.MEDIA_DIR : area === "audit" ? env.AUDIT_DIR : env.KYC_DIR);
  const file = normalize(join(root, key));
  return file.startsWith(root + "/") ? file : null;
}

function objectUrl(bucket: string, key: string): URL {
  const path = key.split("/").map(uriEncode).join("/");
  // R2 and MinIO: path-style on the given endpoint. AWS: virtual-hosted on the regional endpoint.
  if (env.S3_ENDPOINT) return new URL(`${env.S3_ENDPOINT.replace(/\/$/, "")}/${bucket}/${path}`);
  return new URL(`https://${bucket}.s3.${env.S3_REGION}.amazonaws.com/${path}`);
}

async function s3(method: "GET" | "PUT" | "HEAD" | "DELETE", bucket: string, key: string, body?: Buffer, headers: Record<string, string> = {}): Promise<Response> {
  const url = objectUrl(bucket, key);
  const payloadHash = sha256Hex(body ?? "");
  const signed = signV4({
    method,
    url,
    headers: { ...headers, "x-amz-content-sha256": payloadHash },
    payloadHash,
    accessKeyId: env.S3_ACCESS_KEY_ID ?? "",
    secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? "",
    region: env.S3_REGION,
    service: "s3",
  });
  delete signed.host;
  return fetch(url, { method, headers: signed, body: body ? new Uint8Array(body) : undefined, signal: AbortSignal.timeout(30_000) });
}

const bucketFor = (area: Area) =>
  (area === "media" ? env.S3_BUCKET : area === "audit" ? (env.S3_AUDIT_BUCKET ?? env.S3_KYC_BUCKET) : env.S3_KYC_BUCKET) ?? "";

/** Saves one file. Photo variants are immutable (new key per upload); papers are written owner-only on disk. */
export async function putObject(area: Area, key: string, data: Buffer, contentType: string): Promise<void> {
  if (storageDriver === "s3") {
    const res = await s3("PUT", bucketFor(area), key, data, {
      "content-type": contentType,
      "cache-control": area === "media" ? "public, max-age=31536000, immutable" : "private, no-store",
    });
    if (!res.ok) throw new Error(`Storage upload failed (${res.status})`);
    return;
  }
  const file = localPath(area, key);
  if (!file) throw new Error("Bad storage key");
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data, area === "media" ? undefined : { mode: 0o600 });
}

/** Reads one file as a stream, or null when it isn't there. */
export async function getObject(area: Area, key: string): Promise<StoredObject | null> {
  if (storageDriver === "s3") {
    const res = await s3("GET", bucketFor(area), key);
    if (res.status === 404) return null;
    if (!res.ok || !res.body) throw new Error(`Storage read failed (${res.status})`);
    const len = res.headers.get("content-length");
    return { body: res.body, size: len ? Number(len) : null };
  }
  const file = localPath(area, key);
  if (!file) return null;
  try {
    const info = await stat(file);
    return { body: Readable.toWeb(createReadStream(file)) as ReadableStream, size: info.size };
  } catch {
    return null;
  }
}

/** Deletes one file (exports past their keep date). Missing files are fine. */
export async function deleteObject(area: Area, key: string): Promise<void> {
  if (storageDriver === "s3") {
    const res = await s3("DELETE", bucketFor(area), key);
    if (!res.ok && res.status !== 404) throw new Error(`Storage delete failed (${res.status})`);
    return;
  }
  const file = localPath(area, key);
  if (!file) return;
  await rm(file, { force: true });
}

/**
 * Where browsers should load a photo from, when that isn't this API: the CDN base in MEDIA_PUBLIC_URL.
 * Null means "serve it here" (local disk, or a CDN that points back at /media).
 */
export function publicMediaUrl(key: string): string | null {
  if (storageDriver !== "s3" || !env.MEDIA_PUBLIC_URL) return null;
  const base = env.MEDIA_PUBLIC_URL.replace(/\/$/, "");
  if (base.startsWith(`${env.API_URL.replace(/\/$/, "")}/`)) return null;
  return `${base}/${key}`;
}

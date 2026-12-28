/**
 * BlurHash decoder (https://blurha.sh, the published algorithm) for the websites: turns the short string the
 * upload pipeline stores (apps/api/src/lib/blurhash.ts) into a tiny image to paint while a photo loads.
 * The phone apps don't need this: expo-image draws `placeholder={{ blurhash }}` natively.
 */
const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";

function decode83(s: string): number {
  let n = 0;
  for (const ch of s) {
    const d = CHARS.indexOf(ch);
    if (d < 0) throw new Error("Not a BlurHash");
    n = n * 83 + d;
  }
  return n;
}

const sRgbToLinear = (v: number) => {
  const x = v / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
};
const linearToSRgb = (v: number) => {
  const x = Math.max(0, Math.min(1, v));
  return x <= 0.0031308
    ? Math.trunc(x * 12.92 * 255 + 0.5)
    : Math.trunc((1.055 * x ** (1 / 2.4) - 0.055) * 255 + 0.5);
};
const signPow = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;

/** RGB pixels (3 bytes each, rows top to bottom), or null when the string isn't a valid BlurHash. */
export function decodeBlurhash(hash: string, width: number, height: number): Uint8Array | null {
  if (!hash || hash.length < 6) return null;
  try {
    const size = decode83(hash[0]!);
    const ny = Math.floor(size / 9) + 1;
    const nx = (size % 9) + 1;
    if (hash.length !== 4 + 2 * nx * ny) return null;
    const max = (decode83(hash[1]!) + 1) / 166;
    const colors: [number, number, number][] = [];
    const dc = decode83(hash.slice(2, 6));
    colors.push([sRgbToLinear(dc >> 16), sRgbToLinear((dc >> 8) & 255), sRgbToLinear(dc & 255)]);
    for (let i = 1; i < nx * ny; i++) {
      const v = decode83(hash.slice(4 + i * 2, 6 + i * 2));
      colors.push([
        signPow((Math.floor(v / (19 * 19)) - 9) / 9, 2) * max,
        signPow(((Math.floor(v / 19) % 19) - 9) / 9, 2) * max,
        signPow(((v % 19) - 9) / 9, 2) * max,
      ]);
    }
    const out = new Uint8Array(width * height * 3);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let j = 0; j < ny; j++) {
          for (let i = 0; i < nx; i++) {
            const basis =
              Math.cos((Math.PI * x * i) / width) * Math.cos((Math.PI * y * j) / height);
            const c = colors[i + j * nx]!;
            r += c[0] * basis;
            g += c[1] * basis;
            b += c[2] * basis;
          }
        }
        const at = 3 * (x + y * width);
        out[at] = linearToSRgb(r);
        out[at + 1] = linearToSRgb(g);
        out[at + 2] = linearToSRgb(b);
      }
    }
    return out;
  } catch {
    return null;
  }
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!;
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63]! : "=";
    out += i + 2 < bytes.length ? B64[n & 63]! : "=";
  }
  return out;
}

/**
 * A `data:image/bmp` URL of the decoded placeholder (8 × 8 by default, about 330 characters), for a CSS
 * background that the browser smooths when it is stretched. Null when the hash is missing or invalid.
 */
export function blurhashDataUrl(hash: string | null | undefined, size = 8): string | null {
  if (!hash) return null;
  const px = decodeBlurhash(hash, size, size);
  if (!px) return null;
  const rowBytes = Math.ceil((size * 3) / 4) * 4;
  const dataBytes = rowBytes * size;
  const bmp = new Uint8Array(54 + dataBytes);
  const view = new DataView(bmp.buffer);
  bmp[0] = 0x42; // "BM"
  bmp[1] = 0x4d;
  view.setUint32(2, bmp.length, true);
  view.setUint32(10, 54, true); // pixel data offset
  view.setUint32(14, 40, true); // BITMAPINFOHEADER
  view.setInt32(18, size, true);
  view.setInt32(22, size, true); // positive: rows bottom to top
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, dataBytes, true);
  for (let y = 0; y < size; y++) {
    const row = 54 + (size - 1 - y) * rowBytes;
    for (let x = 0; x < size; x++) {
      const src = 3 * (x + y * size);
      bmp[row + x * 3] = px[src + 2]!; // BGR
      bmp[row + x * 3 + 1] = px[src + 1]!;
      bmp[row + x * 3 + 2] = px[src]!;
    }
  }
  return `data:image/bmp;base64,${base64(bmp)}`;
}

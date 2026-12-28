/**
 * BlurHash encoder (https://blurha.sh, the published algorithm), in plain TypeScript so the upload pipeline
 * needs no new dependency. Input is RGBA pixels as sharp's `.raw()` gives them; output is the short string
 * expo-image and the websites can paint as a placeholder while the photo loads.
 */
const CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";

function encode83(n: number, length: number): string {
  let out = "";
  for (let i = 1; i <= length; i++) out += CHARS[Math.floor(n / 83 ** (length - i)) % 83];
  return out;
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

export function encodeBlurhash(
  pixels: Uint8Array | Buffer,
  width: number,
  height: number,
  cx = 4,
  cy = 3,
): string {
  if (cx < 1 || cx > 9 || cy < 1 || cy > 9) throw new Error("BlurHash components must be 1–9");
  if (pixels.length < width * height * 4) throw new Error("BlurHash needs RGBA pixels");
  const factors: [number, number, number][] = [];
  for (let j = 0; j < cy; j++) {
    for (let i = 0; i < cx; i++) {
      const norm = i === 0 && j === 0 ? 1 : 2;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let y = 0; y < height; y++) {
        const cosY = Math.cos((Math.PI * j * y) / height);
        for (let x = 0; x < width; x++) {
          const basis = norm * Math.cos((Math.PI * i * x) / width) * cosY;
          const p = 4 * (x + y * width);
          r += basis * sRgbToLinear(pixels[p]!);
          g += basis * sRgbToLinear(pixels[p + 1]!);
          b += basis * sRgbToLinear(pixels[p + 2]!);
        }
      }
      const scale = 1 / (width * height);
      factors.push([r * scale, g * scale, b * scale]);
    }
  }
  const [dc, ...ac] = factors as [[number, number, number], ...[number, number, number][]];
  let hash = encode83(cx - 1 + (cy - 1) * 9, 1);
  let maxValue = 1;
  if (ac.length) {
    const actualMax = Math.max(...ac.flatMap((f) => f.map(Math.abs)));
    const quantised = Math.floor(Math.max(0, Math.min(82, Math.floor(actualMax * 166 - 0.5))));
    maxValue = (quantised + 1) / 166;
    hash += encode83(quantised, 1);
  } else {
    hash += encode83(0, 1);
  }
  hash += encode83(
    (linearToSRgb(dc[0]) << 16) + (linearToSRgb(dc[1]) << 8) + linearToSRgb(dc[2]),
    4,
  );
  for (const [r, g, b] of ac) {
    const q = (v: number) =>
      Math.floor(Math.max(0, Math.min(18, Math.floor(signPow(v / maxValue, 0.5) * 9 + 9.5))));
    hash += encode83(q(r) * 19 * 19 + q(g) * 19 + q(b), 2);
  }
  return hash;
}

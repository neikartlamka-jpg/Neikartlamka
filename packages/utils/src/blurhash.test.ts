import { describe, expect, it } from "vitest";
import { blurhashDataUrl, decodeBlurhash } from "./blurhash";

// The example hash published on blurha.sh.
const SAMPLE = "LEHV6nWB2yk8pyo0adR*.7kCMdnj";

describe("blurhash decode", () => {
  it("decodes a one-colour hash to that colour everywhere", () => {
    const chars =
      "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";
    const enc = (n: number, len: number) =>
      Array.from({ length: len }, (_, i) => chars[Math.floor(n / 83 ** (len - 1 - i)) % 83]).join(
        "",
      );
    // 1 × 1 component, average colour #C83214.
    const px = decodeBlurhash(`00${enc((0xc8 << 16) | (0x32 << 8) | 0x14, 4)}`, 3, 2)!;
    expect(Array.from(px)).toEqual(Array.from({ length: 6 }, () => [0xc8, 0x32, 0x14]).flat());
  });

  it("decodes the published example", () => {
    const px = decodeBlurhash(SAMPLE, 4, 4)!;
    expect(px).toHaveLength(4 * 4 * 3);
    expect(new Set(px).size).toBeGreaterThan(4);
  });

  it("refuses strings that aren't BlurHashes", () => {
    expect(decodeBlurhash("", 4, 4)).toBeNull();
    expect(decodeBlurhash("LEHV6nWB2yk8", 4, 4)).toBeNull();
    expect(decodeBlurhash("LEHV6nWB2yk8pyo0adR*.7kCMdn\u00e9", 4, 4)).toBeNull();
    expect(blurhashDataUrl(null)).toBeNull();
    expect(blurhashDataUrl("nope")).toBeNull();
  });

  it("makes a small BMP data URL", () => {
    const url = blurhashDataUrl(SAMPLE)!;
    expect(url.startsWith("data:image/bmp;base64,Qk")).toBe(true);
    expect(url.length).toBeLessThan(400);
    const bytes = Uint8Array.from(atob(url.split(",")[1]!), (c) => c.charCodeAt(0));
    expect(bytes.length).toBe(54 + 8 * 8 * 3);
    expect(new DataView(bytes.buffer).getUint32(2, true)).toBe(bytes.length);
  });
});

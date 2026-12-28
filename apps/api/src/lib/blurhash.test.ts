import { describe, expect, it } from "vitest";
import { encodeBlurhash } from "./blurhash";

const solid = (w: number, h: number, rgb: [number, number, number]) => {
  const px = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set([...rgb, 255], i * 4);
  return px;
};

describe("encodeBlurhash", () => {
  it("has the size the format promises (1 + 1 + 4 + 2 per AC component)", () => {
    expect(encodeBlurhash(solid(8, 8, [10, 20, 30]), 8, 8, 4, 3)).toHaveLength(6 + 2 * 11);
    expect(encodeBlurhash(solid(8, 8, [10, 20, 30]), 8, 8, 1, 1)).toHaveLength(6);
  });

  it("encodes a flat colour as that colour with no detail", () => {
    // Size flag 4×3 → "L"; the DC term is the colour itself.
    const h = encodeBlurhash(solid(16, 16, [255, 0, 0]), 16, 16, 4, 3);
    expect(h[0]).toBe("L");
    expect(h.slice(2, 6)).toBe("TI:j"); // 0xFF0000 in base 83
  });

  it("sees detail in a two-tone image", () => {
    const px = solid(16, 16, [255, 255, 255]);
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 8; x++) px.set([0, 0, 0, 255], (x + y * 16) * 4);
    const h = encodeBlurhash(px, 16, 16, 4, 3);
    expect(h.slice(6)).not.toBe(
      encodeBlurhash(solid(16, 16, [128, 128, 128]), 16, 16, 4, 3).slice(6),
    );
  });
});

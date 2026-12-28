export interface LngLat {
  lng: number;
  lat: number;
}

/** Parse a PostGIS hex EWKB point (what the driver returns for geography(Point)). */
export function parsePointEwkb(hex: string): LngLat {
  const bytes = Buffer.from(hex, "hex");
  const little = bytes.readUInt8(0) === 1;
  const type = little ? bytes.readUInt32LE(1) : bytes.readUInt32BE(1);
  const hasSrid = (type & 0x20000000) !== 0;
  const offset = hasSrid ? 9 : 5;
  const lng = little ? bytes.readDoubleLE(offset) : bytes.readDoubleBE(offset);
  const lat = little ? bytes.readDoubleLE(offset + 8) : bytes.readDoubleBE(offset + 8);
  return { lng, lat };
}

/** Churachandpur (Lamka) town centre — the launch area. */
export const LAMKA: LngLat = { lng: 93.6833, lat: 24.3333 };

/** 6-character geohash cell (~1.2 km × 0.6 km) used as the serviceability cache key. */
export function geohash6({ lng, lat }: LngLat): string {
  const base32 = "0123456789bcdefghjkmnpqrstuvwxyz";
  let [latMin, latMax, lngMin, lngMax] = [-90, 90, -180, 180];
  let hash = "";
  let bit = 0;
  let ch = 0;
  let even = true;
  while (hash.length < 6) {
    if (even) {
      const mid = (lngMin + lngMax) / 2;
      if (lng >= mid) {
        ch = (ch << 1) | 1;
        lngMin = mid;
      } else {
        ch <<= 1;
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) {
        ch = (ch << 1) | 1;
        latMin = mid;
      } else {
        ch <<= 1;
        latMax = mid;
      }
    }
    even = !even;
    if (++bit === 5) {
      hash += base32[ch];
      bit = 0;
      ch = 0;
    }
  }
  return hash;
}

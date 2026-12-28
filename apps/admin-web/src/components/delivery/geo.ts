/**
 * Small, dependency-free geometry for the zone editor (phase2plan.md 4.11: "polygon editor plus coordinate input; no
 * Google Maps"). Points are WGS84 { lng, lat }. Drawing uses a local equirectangular projection, which is exact enough
 * for a few kilometres around Lamka.
 */
export type Pt = { lng: number; lat: number };

/** "24.3335, 93.6801" per line → points (lat first, as Google Maps copies them). Null + the bad line on error. */
export function parseRing(text: string): { ring: Pt[]; badLine: number | null } {
  const ring: Pt[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const m = /^(-?\d{1,3}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/.exec(line);
    if (!m) return { ring, badLine: i + 1 };
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (!(lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) return { ring, badLine: i + 1 };
    ring.push({ lat, lng });
  }
  return { ring, badLine: null };
}

export const formatRing = (ring: Pt[]) =>
  ring.map((p) => `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`).join("\n");

export interface Frame {
  minLng: number;
  maxLat: number;
  /** SVG units per degree of longitude / latitude. */
  kx: number;
  ky: number;
  width: number;
  height: number;
}

/** A frame that fits every point with some margin into a width × height box, north up, without stretching. */
export function fitFrame(points: Pt[], width: number, height: number, pad = 0.18): Frame {
  const src = points.length ? points : [{ lng: 93.68, lat: 24.33 }];
  let minLng = Math.min(...src.map((p) => p.lng));
  let maxLng = Math.max(...src.map((p) => p.lng));
  let minLat = Math.min(...src.map((p) => p.lat));
  let maxLat = Math.max(...src.map((p) => p.lat));
  // At least ~1 km across so a single point isn't infinitely zoomed.
  const minSpan = 0.01;
  if (maxLng - minLng < minSpan) {
    const c = (maxLng + minLng) / 2;
    minLng = c - minSpan / 2;
    maxLng = c + minSpan / 2;
  }
  if (maxLat - minLat < minSpan) {
    const c = (maxLat + minLat) / 2;
    minLat = c - minSpan / 2;
    maxLat = c + minSpan / 2;
  }
  const dLng = maxLng - minLng;
  const dLat = maxLat - minLat;
  minLng -= dLng * pad;
  maxLng += dLng * pad;
  minLat -= dLat * pad;
  maxLat += dLat * pad;
  const cos = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  // Same ground distance per SVG unit in both directions.
  const k = Math.min(width / ((maxLng - minLng) * cos), height / (maxLat - minLat));
  const kx = k * cos;
  const ky = k;
  // Centre the content in the box.
  const usedW = (maxLng - minLng) * kx;
  const usedH = (maxLat - minLat) * ky;
  return {
    minLng: minLng - (width - usedW) / 2 / kx,
    maxLat: maxLat + (height - usedH) / 2 / ky,
    kx,
    ky,
    width,
    height,
  };
}

export const toXY = (f: Frame, p: Pt) => ({
  x: (p.lng - f.minLng) * f.kx,
  y: (f.maxLat - p.lat) * f.ky,
});
export const toPt = (f: Frame, x: number, y: number): Pt => ({
  lng: Number((f.minLng + x / f.kx).toFixed(6)),
  lat: Number((f.maxLat - y / f.ky).toFixed(6)),
});

/** Where to insert a new corner: after the corner that starts the closest edge. */
export function nearestEdge(ring: { x: number; y: number }[], x: number, y: number): number {
  if (ring.length < 3) return ring.length - 1;
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len));
    const d = (a.x + t * dx - x) ** 2 + (a.y + t * dy - y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/** Convex hull (Andrew's monotone chain), counter-clockwise. */
export function hull(points: Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a.lng - b.lng || a.lat - b.lat);
  if (p.length < 3) return p;
  const cross = (o: Pt, a: Pt, b: Pt) =>
    (a.lng - o.lng) * (b.lat - o.lat) - (a.lat - o.lat) * (b.lng - o.lng);
  const lower: Pt[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0)
      lower.pop();
    lower.push(q);
  }
  const upper: Pt[] = [];
  for (const q of [...p].reverse()) {
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0)
      upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** An outline around the points with a margin (~300 m), or a small square around one or two points. */
export function outlineAround(points: Pt[]): Pt[] {
  const margin = 0.003;
  const h = hull(points);
  if (h.length < 3) {
    const c = points[0] ?? { lng: 93.68, lat: 24.33 };
    return [
      { lng: c.lng - 0.006, lat: c.lat + 0.006 },
      { lng: c.lng + 0.006, lat: c.lat + 0.006 },
      { lng: c.lng + 0.006, lat: c.lat - 0.006 },
      { lng: c.lng - 0.006, lat: c.lat - 0.006 },
    ];
  }
  const cx = h.reduce((a, p) => a + p.lng, 0) / h.length;
  const cy = h.reduce((a, p) => a + p.lat, 0) / h.length;
  return h.map((p) => {
    const dx = p.lng - cx;
    const dy = p.lat - cy;
    const d = Math.hypot(dx, dy) || 1;
    return {
      lng: Number((p.lng + (dx / d) * margin).toFixed(6)),
      lat: Number((p.lat + (dy / d) * margin).toFixed(6)),
    };
  });
}

/** Rough area in km² (shoelace on the local projection), for the live hint while drawing. */
export function areaKm2(ring: Pt[]): number {
  if (ring.length < 3) return 0;
  const lat0 = (ring.reduce((a, p) => a + p.lat, 0) / ring.length) * (Math.PI / 180);
  const kx = 111.32 * Math.cos(lat0);
  const ky = 110.57;
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    s += a.lng * kx * (b.lat * ky) - b.lng * kx * (a.lat * ky);
  }
  return Math.abs(s) / 2;
}

/** Whether two edges that don't share a corner cross (the API refuses such outlines too). */
export function selfIntersects(ring: Pt[]): boolean {
  const n = ring.length;
  if (n < 4) return false;
  const o = (a: Pt, b: Pt, c: Pt) =>
    Math.sign((b.lng - a.lng) * (c.lat - a.lat) - (b.lat - a.lat) * (c.lng - a.lng));
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = ring[j]!;
      const d = ring[(j + 1) % n]!;
      if (o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0) return true;
    }
  }
  return false;
}

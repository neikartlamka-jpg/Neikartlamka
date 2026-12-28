import "server-only";
import { cookies } from "next/headers";

export interface Place {
  label: string;
  pincode: string;
  lng: number;
  lat: number;
}

export const LOCATION_COOKIE = "tb_loc";

/** New Lamka is the default until the customer picks a locality. */
export const DEFAULT_PLACE: Place = {
  label: "New Lamka",
  pincode: "795006",
  lng: 93.6911,
  lat: 24.3378,
};

export async function getPlace(): Promise<Place> {
  const raw = (await cookies()).get(LOCATION_COOKIE)?.value;
  if (!raw) return DEFAULT_PLACE;
  try {
    const p = JSON.parse(raw) as Partial<Place>;
    if (
      typeof p.lng === "number" &&
      typeof p.lat === "number" &&
      typeof p.label === "string" &&
      typeof p.pincode === "string"
    ) {
      return {
        label: p.label.slice(0, 60),
        pincode: p.pincode.slice(0, 6),
        lng: p.lng,
        lat: p.lat,
      };
    }
  } catch {
    /* fall through */
  }
  return DEFAULT_PLACE;
}

/** The map point plus pincode and locality, so shops that deliver by pincode or locality are judged correctly. */
export const pointOf = (p: Place) => ({
  lng: p.lng,
  lat: p.lat,
  ...(/^[1-9]\d{5}$/.test(p.pincode) ? { pincode: p.pincode } : {}),
  ...(p.label.trim() ? { locality: p.label.trim() } : {}),
});

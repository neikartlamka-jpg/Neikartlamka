"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { api } from "./api";
import { LOCATION_COOKIE } from "./location";

/** Saves the delivery locality. The point comes from our own locality table, never from the client. */
export async function setLocality(localityId: string): Promise<void> {
  const all = await api.location.localities({});
  const loc = all.find((l) => l.id === localityId);
  if (!loc) return;
  (await cookies()).set(LOCATION_COOKIE, JSON.stringify({ label: loc.name, pincode: loc.pincode, lng: loc.point.lng, lat: loc.point.lat }), {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  });
  revalidatePath("/", "layout");
}

import { Linking, Platform } from "react-native";

type Stop = { name: string; address: string; point: { lat: number; lng: number } };

const hasPoint = (p: Stop["point"]) =>
  Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0);

/**
 * Opens a pickup or drop in the phone's maps app (phase1plan.md, R4): Apple Maps on iOS, the default
 * maps app (Google Maps) on Android via geo:. Falls back to Google Maps on the web if no app handles it.
 */
export async function openInMaps(stop: Stop): Promise<void> {
  const label = encodeURIComponent(stop.name);
  const query = hasPoint(stop.point)
    ? `${stop.point.lat},${stop.point.lng}`
    : encodeURIComponent(stop.address);
  const web = `https://www.google.com/maps/search/?api=1&query=${query}`;
  const native =
    Platform.OS === "ios"
      ? hasPoint(stop.point)
        ? `maps:?q=${label}&ll=${query}`
        : `maps:?q=${query}`
      : Platform.OS === "android"
        ? hasPoint(stop.point)
          ? `geo:${query}?q=${query}(${label})`
          : `geo:0,0?q=${query}`
        : null;
  try {
    if (native) {
      await Linking.openURL(native);
      return;
    }
  } catch {
    // No maps app: use the browser.
  }
  await Linking.openURL(web).catch(() => undefined);
}

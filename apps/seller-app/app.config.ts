import type { ExpoConfig } from "expo/config";

/**
 * Hosts whose links open this app (Android App Links, iOS Universal Links): SELLER_APP_LINK_HOSTS
 * (comma-separated), else the host of EXPO_PUBLIC_SELLER_SITE_URL, else seller.neikart.in. Only public domain
 * names count (not localhost or an IP), because Android and Apple verify them over https against the seller
 * website's /.well-known files (apps/seller-web/src/app/.well-known).
 */
function linkHosts(value: string | undefined, fallback: string): string[] {
  const hosts = (value ?? "")
    .split(",")
    .map((v) => {
      const t = v.trim();
      if (!t) return "";
      try {
        return new URL(t.includes("://") ? t : `https://${t}`).hostname.toLowerCase();
      } catch {
        return "";
      }
    })
    .filter((h) => /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(h));
  return hosts.length ? [...new Set(hosts)] : [fallback];
}

const appLinkHosts = linkHosts(
  process.env.SELLER_APP_LINK_HOSTS || process.env.EXPO_PUBLIC_SELLER_SITE_URL,
  "seller.neikart.in",
);
/** Seller-website pages the app handles (app/+native-intent.tsx → src/lib/web-links.ts). */
/**
 * Passkeys (src/lib/passkey.ts): the relying-party domain, the API's PASSKEY_RP_ID. iOS needs the
 * `webcredentials:` associated domain (that site's apple-app-site-association lists the app); Android
 * checks the site's assetlinks.json (get_login_creds). Blank or not a public domain → no passkeys in the app.
 */
const passkeyHosts = linkHosts(process.env.EXPO_PUBLIC_PASSKEY_RP_ID, "").filter(Boolean);
const appLinkPaths = [
  "/orders",
  "/products",
  "/stock",
  "/reviews",
  "/disputes",
  "/promotions",
  "/reports",
  "/notifications",
  "/rider",
];

/**
 * EAS project (expo.dev): blank until the client's EAS account exists. `eas init` cannot write into a
 * dynamic config, so its id comes from EAS_PROJECT_ID (or EXPO_PUBLIC_EAS_PROJECT_ID); blank → no
 * extra.eas, local builds and `expo export` still work and push registration stays off (src/lib/push.ts).
 */
const easProjectId = (
  process.env.EAS_PROJECT_ID ||
  process.env.EXPO_PUBLIC_EAS_PROJECT_ID ||
  ""
).trim();
const easOwner = (process.env.EAS_OWNER || "").trim();
/** Android push (FCM): an EAS "file" environment variable holding google-services.json. Absent → no FCM. */
const googleServicesFile = (process.env.GOOGLE_SERVICES_JSON || "").trim();

/**
 * Store builds (eas.json "production" sets APP_VARIANT=production) must talk to the real https API: the code
 * falls back to the emulator's http://10.0.2.2:4000, which would ship a dead app. Fail the build instead.
 */
if (process.env.APP_VARIANT === "production") {
  for (const key of ["EXPO_PUBLIC_API_URL", "EXPO_PUBLIC_AUTH_ORIGIN"] as const) {
    const value = (process.env[key] ?? "").trim();
    if (!value.startsWith("https://")) {
      throw new Error(
        `${key} must be an https:// URL for a production build (set it in the EAS "production" environment).`,
      );
    }
  }
}

/** NEIKart seller app, with rider mode for users who have the rider role. */
const config: ExpoConfig = {
  name: "NEIKart Seller",
  slug: "toumun-bazaar-seller",
  scheme: "toumunseller",
  version: "0.1.0",
  ...(easOwner ? { owner: easOwner } : {}),
  ...(easProjectId ? { extra: { eas: { projectId: easProjectId } } } : {}),
  orientation: "default",
  userInterfaceStyle: "light",
  icon: "./assets/brand/icon.png",
  backgroundColor: "#F5F6F5",
  android: {
    package: "in.toumunbazaar.seller",
    // No Android cloud/device-transfer backups of app data (sign-in token, cached account data): MASVS-STORAGE.
    allowBackup: false,
    // Foreground is the icon shrunk into the 66% safe zone, so launcher masks (circle, squircle) do not crop it.
    adaptiveIcon: { foregroundImage: "./assets/brand/adaptive-icon.png", backgroundColor: "#FFFFFF" },
    ...(googleServicesFile ? { googleServicesFile } : {}),
    // Phase 1 asks for camera, photos and notifications only: never the microphone or location, even if a
    // library's manifest brings them in.
    blockedPermissions: [
      "android.permission.RECORD_AUDIO",
      "android.permission.ACCESS_FINE_LOCATION",
      "android.permission.ACCESS_COARSE_LOCATION",
      "android.permission.ACCESS_BACKGROUND_LOCATION",
      "android.permission.SYSTEM_ALERT_WINDOW",
      // The system photo picker needs no storage permission. (WRITE_EXTERNAL_STORAGE stays: expo-image-picker
      // asks for it with the camera on Android 9 and older, and declares it only up to API 32.)
      "android.permission.READ_EXTERNAL_STORAGE",
    ],
    // Verified App Links: links to the seller website's orders, products, … open in the app once the
    // seller website's assetlinks.json lists its key.
    intentFilters: [
      {
        action: "VIEW",
        autoVerify: true,
        data: appLinkHosts.flatMap((host) =>
          appLinkPaths.map((pathPrefix) => ({ scheme: "https", host, pathPrefix })),
        ),
        category: ["BROWSABLE", "DEFAULT"],
      },
    ],
  },
  // Sign in with Apple (App Store rule 4.8, since Google is offered). The API accepts this bundle id via APPLE_BUNDLE_IDS.
  ios: {
    bundleIdentifier: "in.toumunbazaar.seller",
    supportsTablet: true,
    usesAppleSignIn: true,
    // Only standard HTTPS/TLS: exempt from export-compliance paperwork (no question on every TestFlight upload).
    config: { usesNonExemptEncryption: false },
    // Universal Links for the same pages (the seller website's apple-app-site-association lists this app).
    associatedDomains: [
      ...appLinkHosts.map((host) => `applinks:${host}`),
      ...passkeyHosts.map((host) => `webcredentials:${host}`),
    ],
  },
  web: { bundler: "metro", output: "single", favicon: "./assets/brand/mark-512.png" },
  plugins: [
    "expo-router",
    // Android: no system "force dark" over the light UI.
    "./plugins/with-no-force-dark",
    // No biometric unlock in the app: no Face ID permission string.
    ["expo-secure-store", { faceIDPermission: false }],
    "expo-apple-authentication",
    // New-order ringtone (scripts/make-new-order-sound.mjs): the "new_order_ring" Android channel and the iOS push
    // sound (apps/api/src/lib/push.ts), and the in-app ring until the seller taps "Seen" (src/lib/new-order-ring.ts).
    ["expo-notifications", { color: "#022A6D", sounds: ["./assets/sounds/new_order.wav"] }],
    // Plays that ring in the app only: no microphone, no background audio.
    [
      "expo-audio",
      { microphonePermission: false, recordAudioAndroid: false, enableBackgroundPlayback: false },
    ],
    [
      "expo-image-picker",
      {
        photosPermission: "Choose photos of your products and shop.",
        cameraPermission:
          "Take photos of your products and of deliveries you hand over, and scan product barcodes.",
        microphonePermission: false,
      },
    ],
    [
      "expo-camera",
      {
        // Same text as expo-image-picker's: iOS keeps one camera message for the app.
        cameraPermission:
          "Take photos of your products and of deliveries you hand over, and scan product barcodes.",
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    "expo-sharing",
    [
      "expo-font",
      {
        fonts: [
          "./assets/fonts/IBMPlexSans_400Regular.ttf",
          "./assets/fonts/IBMPlexSans_500Medium.ttf",
          "./assets/fonts/IBMPlexSans_600SemiBold.ttf",
        ],
      },
    ],
    [
      "expo-splash-screen",
      { image: "./assets/brand/mark-512.png", imageWidth: 160, backgroundColor: "#FFFFFF" },
    ],
  ],
  // React Compiler (babel-preset-expo ships the plugin): automatic memoisation, no manual useMemo churn.
  experiments: { typedRoutes: false, reactCompiler: true },
};

export default config;

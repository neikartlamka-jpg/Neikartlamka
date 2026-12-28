// Builds the deep link that makes an Expo development build load the JS bundle from Metro, e.g.
//   toumun://expo-development-client/?url=http%3A%2F%2F10.0.2.2%3A8081&disableOnboarding=1
// Runs on the computer running Maestro.
//
// In:  APP_SCHEME (set by the flow), METRO_URL (optional, as the phone sees Metro;
//      default http://10.0.2.2:8081 = the Android emulator's view of this computer),
//      SKIP_DEV_CLIENT (optional: "true" for a build that has its JS bundled, e.g. preview)
// Out: output.devClientLink ("" when skipped)
var metro = typeof METRO_URL !== "undefined" && METRO_URL ? String(METRO_URL) : "http://10.0.2.2:8081";
var skip = typeof SKIP_DEV_CLIENT !== "undefined" && String(SKIP_DEV_CLIENT) === "true";
if (typeof APP_SCHEME === "undefined" || !APP_SCHEME) throw new Error("dev-client-link.js needs APP_SCHEME");

output.devClientLink = skip
  ? ""
  : APP_SCHEME + "://expo-development-client/?url=" + encodeURIComponent(metro) + "&disableOnboarding=1";

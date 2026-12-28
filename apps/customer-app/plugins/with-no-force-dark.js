// Android: never let the system auto-darken the light UI (phase1plan.md, A18).
// Adds <item name="android:forceDarkAllowed">false</item> to the app theme at prebuild.
const { AndroidConfig, withAndroidStyles } = require("expo/config-plugins");

module.exports = function withNoForceDark(config) {
  return withAndroidStyles(config, (cfg) => {
    cfg.modResults = AndroidConfig.Styles.assignStylesValue(cfg.modResults, {
      add: true,
      name: "android:forceDarkAllowed",
      value: "false",
      targetApi: "29",
      parent: AndroidConfig.Styles.getAppThemeGroup(),
    });
    return cfg;
  });
};

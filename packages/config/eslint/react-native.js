// ESLint for the Expo apps and packages/ui-native: base + React hooks + React Native accessibility rules.
import reactHooks from "eslint-plugin-react-hooks";
import reactNativeA11y from "eslint-plugin-react-native-a11y";
import base from "./base.js";

/**
 * eslint-plugin-react-native-a11y ships only legacy (eslintrc) presets, so its "all" preset (common, iOS and
 * Android rules) is wrapped here as a flat-config block: the plugin object under its usual name, its rules,
 * and JSX parsing (typescript-eslint already parses .tsx).
 */
const a11y = {
  files: ["**/*.{js,jsx,ts,tsx}"],
  plugins: { "react-native-a11y": reactNativeA11y },
  languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
  rules: {
    ...reactNativeA11y.configs.all.rules,
    // Off on purpose: it wants an accessibilityHint wherever there is an accessibilityLabel. Apple and Android
    // treat hints as optional, for results a label doesn't make obvious; a hint on every control only makes
    // VoiceOver/TalkBack slower. Add hints by hand where the outcome isn't clear.
    "react-native-a11y/has-accessibility-hint": "off",
  },
};

export default [
  ...base,
  reactHooks.configs.flat.recommended,
  a11y,
  {
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "react-native",
              importNames: ["FlatList"],
              message: "Use FlashList from @shopify/flash-list for lists.",
            },
          ],
        },
      ],
    },
  },
];

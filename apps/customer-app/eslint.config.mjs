import config from "@toumun/config/eslint/react-native";

export default [
  { ignores: ["dist/**", ".expo/**", "babel.config.js", "metro.config.js", "plugins/**"] },
  ...config,
];

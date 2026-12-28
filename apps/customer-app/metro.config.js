// Expo's default config already understands the pnpm workspace (watch folders and node_modules lookup).
const { getDefaultConfig } = require("expo/metro-config");

module.exports = getDefaultConfig(__dirname);

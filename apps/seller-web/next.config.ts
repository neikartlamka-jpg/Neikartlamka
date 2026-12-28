import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  reactCompiler: true,
  poweredByHeader: false,
  // Keep client demos clean; errors still show in the overlay.
  devIndicators: false,
  transpilePackages: ["@toumun/ui-web", "@toumun/tokens", "@toumun/utils", "@toumun/api-client", "@toumun/contracts", "@toumun/domain", "@toumun/i18n"],
  images: {
    loader: "custom",
    loaderFile: "./src/lib/image-loader.ts",
    // Our media service renders exactly these widths.
    deviceSizes: [400, 800, 1600],
    imageSizes: [200],
  },
  experimental: { optimizePackageImports: ["@phosphor-icons/react"] },
};

export default config;

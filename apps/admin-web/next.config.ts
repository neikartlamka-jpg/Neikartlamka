import type { NextConfig } from "next";

/**
 * The admin panel lives under a hidden path (e.g. /adminowner/signin); nothing answers at /signin.
 * This only keeps bots and casual visitors away. The real protection is the hashed password, sign-in
 * lockout, rate limits and short admin sessions. Set ADMIN_BASE_PATH at build time to your own value.
 */
const basePath = process.env.ADMIN_BASE_PATH ?? "/adminowner";
if (!/^\/[A-Za-z0-9_-]{4,64}$/.test(basePath))
  throw new Error(
    "ADMIN_BASE_PATH must look like /your-private-path (4–64 letters, digits, - or _).",
  );

const config: NextConfig = {
  basePath,
  // Client code needs it for plain <a>, <img> and <form> paths, which Next doesn't prefix.
  env: { NEXT_PUBLIC_ADMIN_BASE_PATH: basePath },
  output: "standalone",
  reactCompiler: true,
  poweredByHeader: false,
  // Keep client demos clean; errors still show in the overlay.
  devIndicators: false,
  transpilePackages: [
    "@toumun/ui-web",
    "@toumun/tokens",
    "@toumun/utils",
    "@toumun/api-client",
    "@toumun/contracts",
    "@toumun/domain",
    "@toumun/i18n",
  ],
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

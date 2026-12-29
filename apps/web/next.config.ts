import type { NextConfig } from "next";

// The admin panel lives on its own host; someone typing neikart.in/adminowner is sent there.
const ADMIN_URL = (process.env.NEXT_PUBLIC_ADMIN_URL ?? "").replace(/\/$/, "");
const ADMIN_BASE_PATH = process.env.ADMIN_BASE_PATH ?? "/adminowner";

const config: NextConfig = {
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
  experimental: {
    optimizePackageImports: ["@phosphor-icons/react"],
    // Pages seen in the last 30 s reopen instantly from the browser's cache (saving the cart or account refreshes it).
    staleTimes: { dynamic: 30 },
  },
  async redirects() {
    if (!/^https:\/\//.test(ADMIN_URL) || !/^\/[A-Za-z0-9_-]{4,64}$/.test(ADMIN_BASE_PATH))
      return [];
    return [
      { source: ADMIN_BASE_PATH, destination: `${ADMIN_URL}${ADMIN_BASE_PATH}`, permanent: false },
      {
        source: `${ADMIN_BASE_PATH}/:path*`,
        destination: `${ADMIN_URL}${ADMIN_BASE_PATH}/:path*`,
        permanent: false,
      },
    ];
  },
};

export default config;

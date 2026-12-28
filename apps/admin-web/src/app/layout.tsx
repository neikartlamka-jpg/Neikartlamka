import { ta } from "@toumun/i18n/admin";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { connection } from "next/server";
import { DialogFocusTrap } from "@/components/dialog-focus";
import { Toaster } from "@/components/toast";
import "./globals.css";
import { ReconfirmDialog } from "@/components/reconfirm-dialog";

const plex = localFont({
  src: [
    {
      path: "../../node_modules/@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-normal.woff2",
      style: "normal",
    },
    {
      path: "../../node_modules/@fontsource-variable/ibm-plex-sans/files/ibm-plex-sans-latin-wght-italic.woff2",
      style: "italic",
    },
  ],
  weight: "100 700",
  display: "swap",
  variable: "--font-plex",
  adjustFontFallback: "Arial",
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_ADMIN_URL ?? "http://localhost:3002"),
  title: { default: "NEIKart Admin", template: "%s | NEIKart Admin" },
  description: ta("admin.meta.description"),
  applicationName: "NEIKart Admin",
  robots: { index: false, follow: false },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = { themeColor: "#ffffff", width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Render per request so each page carries the CSP nonce from proxy.ts.
  await connection();
  return (
    <html lang="en-IN" className={plex.variable}>
      <body className="min-h-dvh text-ink antialiased">
        <a
          href="#main"
          className="sr-only z-50 rounded-sm bg-ink px-4 py-3 text-white focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          {ta("admin.common.skipToContent")}
        </a>
        {children}
        <Toaster />
        <ReconfirmDialog />
        <DialogFocusTrap />
      </body>
    </html>
  );
}

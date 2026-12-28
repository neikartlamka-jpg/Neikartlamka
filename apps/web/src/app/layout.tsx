import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { preconnect } from "react-dom";
import { PasskeyOfferCard } from "@/components/account/passkey-offer";
import { BottomNav } from "@/components/bottom-nav";
import { CartProvider } from "@/components/cart";
import { CompareBar } from "@/components/discovery/compare-bar";
import { CartBar } from "@/components/cart-bar";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { SessionHint } from "@/components/session-hint";
import { SiteChrome } from "@/components/site-chrome";
import { MEDIA_ORIGIN } from "@/lib/media";
import { getPrefs, getT } from "@/lib/prefs";
import { getMe } from "@/lib/session";
import { CATALOGUES, DEFAULT_LOCALE, htmlLang } from "@toumun/i18n";
import { PreferencesProvider } from "@toumun/i18n/react";
import "./globals.css";
import { MaintenanceBanner } from "@/components/maintenance-banner";

/**
 * IBM Plex Sans variable (Google Fonts 3.201), cut to what the site sets (34 KB instead of 45 KB):
 * width pinned at 100, weight axis 400–700, Latin + Latin-1 + ₹ + common punctuation and arrows.
 *   fonttools varLib.instancer "IBMPlexSans[wdth,wght].ttf" wdth=100 wght=400:700 -o plex.ttf
 *   pyftsubset plex.ttf --flavor=woff2 --unicodes="U+0020-007E,U+00A0-00FF,U+0131,U+0152-0153,
 *     U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2002,U+2009-200B,U+2010-2011,U+2013-2014,U+2018-201A,
 *     U+201C-201E,U+2020-2022,U+2026,U+2030,U+2032-2033,U+2039-203A,U+2044,U+20AC,U+20B9,U+2122,
 *     U+2190-2193,U+2212,U+2215,U+FEFF,U+FFFD"
 */
const plex = localFont({
  src: "../fonts/ibm-plex-sans-latin-wght-400-700.woff2",
  style: "normal",
  weight: "400 700",
  display: "swap",
  variable: "--font-plex",
  adjustFontFallback: "Arial",
});

/**
 * Italic is only for shop quotes: fetched when one appears, never preloaded ahead of the main photo.
 * Cut the same way from "IBMPlexSans-Italic[wdth,wght].ttf" (37 KB instead of 50 KB).
 */
const plexItalic = localFont({
  src: "../fonts/ibm-plex-sans-latin-wght-400-700-italic.woff2",
  style: "italic",
  weight: "400 700",
  display: "swap",
  preload: false,
  variable: "--font-plex-italic",
  adjustFontFallback: "Arial",
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
    title: { default: t("web.meta.siteTitle"), template: "%s · NEIKart" },
    description: t("web.meta.siteDescription"),
    applicationName: "NEIKart",
    openGraph: { type: "website", siteName: "NEIKart", locale: "en_IN" },
    twitter: { card: "summary_large_image" },
    formatDetection: { telephone: false },
  };
}

export const viewport: Viewport = {
  themeColor: "#022a6d",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The main photo of most pages comes from the media service: open that connection while the HTML streams.
  preconnect(MEDIA_ORIGIN);
  const [me, prefs, t] = await Promise.all([getMe(), getPrefs(), getT()]);
  return (
    <html
      lang={htmlLang(prefs.locale)}
      className={`${plex.variable} ${plexItalic.variable}`}
      data-saver={prefs.dataSaver ? "" : undefined}
    >
      <body className="flex min-h-dvh flex-col pb-[calc(4rem+env(safe-area-inset-bottom))] has-[[data-focused-layout]]:pb-0 lg:pb-0">
        <a
          href="#main"
          className="sr-only z-50 rounded-sm bg-ink px-4 py-3 text-white focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          {t("skip.toContent")}
        </a>
        <PreferencesProvider
          locale={prefs.locale}
          dataSaver={prefs.dataSaver}
          // Client components get English with the bundle; any other language comes with the page.
          messages={prefs.locale === DEFAULT_LOCALE ? undefined : CATALOGUES[prefs.locale]}
        >
          <SessionHint signedIn={me != null}>
            <CartProvider>
              <MaintenanceBanner />
              <SiteChrome>
                <Header />
              </SiteChrome>
              <main id="main" className="flex-1">
                {children}
              </main>
              <SiteChrome>
                <Footer />
                <CartBar />
                <BottomNav />
                <CompareBar />
              </SiteChrome>
              {me ? <PasskeyOfferCard /> : null}
            </CartProvider>
          </SessionHint>
        </PreferencesProvider>
      </body>
    </html>
  );
}

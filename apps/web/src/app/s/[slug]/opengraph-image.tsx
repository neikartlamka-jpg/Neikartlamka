import { ImageResponse } from "next/og";
import { safe } from "@toumun/api-client";
import { api } from "@/lib/api";
import { OG_SIZE, OgCard, logoDataUrl, photoDataUrl } from "@/lib/og";
import { imageUrl } from "@/lib/seo";
import { createTranslator } from "@toumun/i18n";

/** Social cards stay English and static (no cookies). */
const t = createTranslator();

export const alt = t("web.og.shopAlt");
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { data } = await safe(api.catalog.store({ slug }));
  const logo = await logoDataUrl();
  if (!data)
    return new ImageResponse(
      <OgCard logo={logo} eyebrow="NEIKart" title={t("web.og.fallbackTitle")} />,
      size,
    );
  const s = data.store;
  const rating =
    s.ratingCount >= 5
      ? t("web.og.shopRating", { rating: s.ratingAvg.toFixed(1), count: s.ratingCount })
      : null;
  return new ImageResponse(
    <OgCard
      logo={logo}
      eyebrow={
        s.sinceYear
          ? t("web.og.shopEyebrowSince", { locality: s.locality, year: String(s.sinceYear) })
          : t("web.og.shopEyebrow", { locality: s.locality })
      }
      title={s.name}
      detail={rating ?? s.tagline}
      photo={await photoDataUrl(
        imageUrl((s.logoImage ?? s.coverImage)?.key)?.replace(/\.webp$/, ".jpg") ?? null,
      )}
    />,
    size,
  );
}

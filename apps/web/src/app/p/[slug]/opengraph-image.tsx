import { ImageResponse } from "next/og";
import { safe } from "@toumun/api-client";
import { formatINR } from "@toumun/utils/money";
import { api } from "@/lib/api";
import { OG_SIZE, OgCard, logoDataUrl, photoDataUrl } from "@/lib/og";
import { imageUrl } from "@/lib/seo";
import { createTranslator } from "@toumun/i18n";

/** Social cards stay English and static (no cookies). */
const t = createTranslator();

export const alt = t("web.og.productAlt");
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { data: p } = await safe(api.catalog.product({ slug }));
  const logo = await logoDataUrl();
  if (!p)
    return new ImageResponse(
      <OgCard logo={logo} eyebrow="NEIKart" title={t("web.og.fallbackTitle")} />,
      size,
    );
  const price = Math.min(...p.variants.map((v) => v.pricePaise));
  const shop = p.store.isPlatformOwned ? "NEIKart" : p.store.name;
  return new ImageResponse(
    <OgCard
      logo={logo}
      eyebrow={t("web.og.productEyebrow", { shop, locality: p.store.locality })}
      title={p.title}
      detail={Number.isFinite(price) ? formatINR(price) : null}
      photo={await photoDataUrl(imageUrl(p.images[0]?.key)?.replace(/\.webp$/, ".jpg") ?? null)}
    />,
    size,
  );
}

import { ImageResponse } from "next/og";
import { createTranslator } from "@toumun/i18n";
import { OG_SIZE, OgCard, logoDataUrl } from "@/lib/og";

/** Social cards stay English and static (no cookies). */
const t = createTranslator();

export const alt = t("web.meta.siteTitle");
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image() {
  return new ImageResponse(
    <OgCard
      logo={await logoDataUrl()}
      eyebrow={t("footer.place")}
      title={t("web.og.homeTitle")}
      detail={t("web.og.homeDetail")}
    />,
    size,
  );
}

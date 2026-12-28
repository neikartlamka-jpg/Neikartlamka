import type { ProductCard } from "@toumun/contracts";
import type { ProductCardData } from "@toumun/ui-native";
import { tNow } from "./i18n";
import { mediaUrl } from "./media";

/** One mapping from the API's product card to the tile, so every list shows the same labels (e.g. "Second hand"). */
export function toCardData(item: ProductCard): ProductCardData {
  return {
    title: item.title,
    storeName: item.store.isPlatformOwned ? tNow()("app.card.soldByNeikart") : tNow()("app.card.soldByShop", { shop: item.store.name }),
    imageUri: mediaUrl(item.image?.key, 400),
    blurhash: item.image?.blurhash ?? null,
    pricePaise: item.pricePaise,
    mrpPaise: item.mrpPaise,
    ratingAvg: item.ratingAvg,
    ratingCount: item.ratingCount,
    // "Sponsored" only on a paid advert, which always carries its ad id (views and clicks are counted).
    isSponsored: !!item.adId,
    sponsoredLabel: tNow()("app.home.sponsored"),
    inStock: item.inStock,
    isSecondHand: item.isSecondHand,
  };
}

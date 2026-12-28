import type { ProductDetail } from "@toumun/contracts";

/** Only what the buy box reads: the whole product would be serialised into the page for the browser. */
export type BuyBoxProduct = Pick<ProductDetail, "id" | "slug" | "title" | "secondHand" | "optionAxes" | "variants"> & {
  images: { key: string }[];
  store: Pick<ProductDetail["store"], "name" | "slug">;
};

/** Picks the buy box's fields from a product (server side, before it crosses to the client). */
export function buyBoxProduct(p: ProductDetail): BuyBoxProduct {
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    secondHand: p.secondHand,
    optionAxes: p.optionAxes,
    variants: p.variants,
    images: p.images.slice(0, 1).map((i) => ({ key: i.key })),
    store: { name: p.store.name, slug: p.store.slug },
  };
}

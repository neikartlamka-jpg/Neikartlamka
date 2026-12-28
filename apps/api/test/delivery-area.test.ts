import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OnboardingState, ProductCard, ProductDetail, StoreCard } from "@toumun/contracts";
import { expectError, localityId, newPhone, ok, q, rpc, shop, signIn, type Shop } from "./helpers";

type SearchOut = { page: { items: ProductCard[]; total: number } };

/** Listings and the product page judge pincode and locality shops by the customer's address, not only the radius. */
describe("catalogue delivery areas", () => {
  let s: Shop;
  let slug: string;
  let title: string;
  let point: { lng: number; lat: number };

  const setMode = (
    mode: "radius" | "pincodes" | "zones",
    pincodes: string[] = [],
    localities: string[] = [],
  ) =>
    q(
      `update stores set delivery_mode = $2, delivery_pincodes = $3, delivery_localities = $4 where id = $1`,
      [
        s.storeId,
        mode,
        `{${pincodes.join(",")}}`,
        `{${localities.map((l) => `"${l}"`).join(",")}}`,
      ],
    );

  beforeAll(async () => {
    s = await shop(108);
    const [p] = await q<{ slug: string; title: string }>(
      `select slug, title from products where id = $1`,
      [s.variants[0]!.productId],
    );
    slug = p!.slug;
    title = p!.title;
    const [loc] = await q<{ lng: number; lat: number }>(
      `select ST_X(location::geometry) as lng, ST_Y(location::geometry) as lat from stores where id = $1`,
      [s.storeId],
    );
    point = { lng: Number(loc!.lng), lat: Number(loc!.lat) };
  });

  afterAll(async () => {
    await setMode("radius");
  });

  const here = { pincode: "795006", locality: "New Lamka" };
  const product = (extra: object = here) =>
    ok<ProductDetail>("catalog.product", { slug, point: { ...point, ...extra } });
  const listed = async (extra: object = here) => {
    const r = await ok<SearchOut>("catalog.search", {
      q: title,
      point: { ...point, ...extra },
      limit: 48,
    });
    return r.page.items.some((i) => i.slug === slug);
  };
  const shopListed = async (extra: object = here) => {
    const r = await ok<StoreCard[]>("catalog.stores", { point: { ...point, ...extra } });
    return r.some((x) => x.id === s.storeId);
  };

  it("radius shops deliver within their radius whatever the pincode", async () => {
    await setMode("radius");
    expect((await product()).delivery.deliverable).toBe(true);
    expect(await listed()).toBe(true);
  });

  it("pincode shops deliver only to their pincodes, even next door", async () => {
    await setMode("pincodes", ["795128"]);
    const away = await product();
    expect(away.delivery.deliverable).toBe(false);
    expect(away.delivery.etaText).toMatch(/doesn't deliver/);
    expect(await listed()).toBe(false);
    expect(await shopListed()).toBe(false);

    await setMode("pincodes", ["795128", "795006"]);
    expect((await product()).delivery.deliverable).toBe(true);
    expect(await listed()).toBe(true);
    expect(await shopListed()).toBe(true);
  });

  it("locality shops match the locality name, any case", async () => {
    await setMode("zones", [], ["Bungmual"]);
    expect((await product()).delivery.deliverable).toBe(false);
    expect(await listed()).toBe(false);

    await setMode("zones", [], ["new lamka"]);
    expect((await product()).delivery.deliverable).toBe(true);
    expect(await listed()).toBe(true);
  });

  it("falls back to the radius when only a map point is known", async () => {
    await setMode("pincodes", ["795128"]);
    expect((await product({})).delivery.deliverable).toBe(true);
    expect(await listed({})).toBe(true);
  });
});

describe("onboarding delivery area", () => {
  it("a new shop can choose pincodes or localities, as in Shop settings", async () => {
    const token = await signIn(newPhone());
    await ok(
      "onboarding.saveBusiness",
      {
        legalName: "Area Traders",
        displayName: "Area Traders",
        businessType: "individual",
        pan: "ABCDE1234F",
        panHolderName: "Test Owner",
        acceptTerms: true,
        channel: "web",
      },
      token,
    );
    const base = {
      name: "Area Corner",
      ownerName: "Test Owner",
      phone: "+919876543210",
      contactEmail: "area@example.com",
      line1: "Shop 2, Tedim Road",
      localityId: await localityId(),
      deliveryRadiusM: 3000,
      prepMinutes: 20,
    };

    const plain = await ok<OnboardingState>("onboarding.saveShop", base, token);
    expect(plain.shop).toMatchObject({
      deliveryMode: "radius",
      deliveryPincodes: [],
      deliveryLocalities: [],
    });

    expectError(
      await rpc(
        "onboarding.saveShop",
        { ...base, deliveryMode: "pincodes", deliveryPincodes: [] },
        token,
      ),
      "BAD_REQUEST",
    );
    const pins = await ok<OnboardingState>(
      "onboarding.saveShop",
      { ...base, deliveryMode: "pincodes", deliveryPincodes: ["795128", "795128", "795006"] },
      token,
    );
    expect(pins.shop).toMatchObject({
      deliveryMode: "pincodes",
      deliveryPincodes: ["795128", "795006"],
    });

    expectError(
      await rpc(
        "onboarding.saveShop",
        { ...base, deliveryMode: "zones", deliveryLocalities: ["Nowhere town"] },
        token,
      ),
      "BAD_REQUEST",
    );
    const zones = await ok<OnboardingState>(
      "onboarding.saveShop",
      { ...base, deliveryMode: "zones", deliveryLocalities: ["new lamka"] },
      token,
    );
    expect(zones.shop).toMatchObject({ deliveryMode: "zones", deliveryLocalities: ["New Lamka"] });

    // Saving without a mode keeps the area already chosen.
    const kept = await ok<OnboardingState>("onboarding.saveShop", base, token);
    expect(kept.shop?.deliveryMode).toBe("zones");
  });
});

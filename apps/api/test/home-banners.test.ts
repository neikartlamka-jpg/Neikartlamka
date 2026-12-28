import { afterAll, describe, expect, it } from "vitest";
import { HOME_BANNERS_MAX, type HomeBanner } from "@toumun/contracts";
import { ok, q } from "./helpers";

type Home = { banners: HomeBanner[]; banner: HomeBanner | null };

const PREFIX = "Test banner";
const ours = (home: Home) => home.banners.filter((b) => b.title.startsWith(PREFIX));

async function addBanner(b: {
  title: string;
  sort: number;
  placement?: "home_top" | "home_mid" | "category_top";
  imageKey?: string | null;
  sponsored?: boolean;
  from?: string;
  to?: string | null;
}) {
  await q(
    `insert into banners (placement, title, subtitle, image_key, alt, href, is_sponsored, sort, active_from, active_to)
     values ($1, $2, $3, $4, $5, $6, $7, $8, now() + $9::interval, now() + $10::interval)`,
    [
      b.placement ?? "home_top",
      `${PREFIX} ${b.title}`,
      `${b.title} subtitle`,
      b.imageKey ?? null,
      `${b.title} photo`,
      `/c/${b.title.toLowerCase()}`,
      b.sponsored ?? false,
      b.sort,
      b.from ?? "-1 hour",
      b.to === undefined ? null : b.to,
    ],
  );
}

afterAll(async () => {
  await q(`delete from banners where title like $1`, [`${PREFIX}%`]);
});

describe("home banner set", () => {
  it("returns every active home banner in the admin's order, and the old single field is the first", async () => {
    await addBanner({ title: "Second", sort: 1002, sponsored: true });
    await addBanner({ title: "First", sort: 1001, imageKey: "banners/first" });
    await addBanner({ title: "Third", sort: 1003 });
    // Not shown: ended, not started yet, or another placement.
    await addBanner({ title: "Ended", sort: 1000, to: "-1 minute" });
    await addBanner({ title: "Later", sort: 1000, from: "1 day" });
    await addBanner({ title: "Middle", sort: 1000, placement: "home_mid" });

    const home = await ok<Home>("catalog.home", {});
    expect(ours(home).map((b) => b.title)).toEqual([
      `${PREFIX} First`,
      `${PREFIX} Second`,
      `${PREFIX} Third`,
    ]);
    expect(home.banner).toEqual(home.banners[0]);

    const [first, second, third] = ours(home);
    expect(first).toEqual({
      title: `${PREFIX} First`,
      subtitle: "First subtitle",
      href: "/c/first",
      image: { key: "banners/first", alt: "First photo" },
      isSponsored: false,
    });
    expect(second!.isSponsored).toBe(true);
    expect(third!.image).toBeNull();
  });

  it("caps the set", async () => {
    for (let i = 0; i < HOME_BANNERS_MAX + 2; i++) {
      await addBanner({ title: `Extra ${i}`, sort: -100 + i });
    }
    const home = await ok<Home>("catalog.home", {});
    expect(home.banners).toHaveLength(HOME_BANNERS_MAX);
    expect(home.banners.map((b) => b.title)).toEqual(
      Array.from({ length: HOME_BANNERS_MAX }, (_, i) => `${PREFIX} Extra ${i}`),
    );
    expect(home.banner?.title).toBe(`${PREFIX} Extra 0`);
  });
});

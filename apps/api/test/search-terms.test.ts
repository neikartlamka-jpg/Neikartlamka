import { describe, expect, it } from "vitest";
import { app } from "../src/app";
import { searchTerms, singular } from "../src/modules/catalog/search-terms";

const search = async (q: string) => {
  const res = await app.request("/rpc/catalog/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ json: { q } }),
  });
  const body = (await res.json()) as { json: { page: { total: number; items: { title: string }[] } } };
  return body.json.page;
};

describe("search words", () => {
  it("turns plurals into singular words", () => {
    expect(singular("phones")).toBe("phone");
    expect(singular("batteries")).toBe("battery");
    expect(singular("boxes")).toBe("box");
    expect(singular("glass")).toBe("glass");
    expect(singular("rice")).toBe("rice");
  });

  it("adds the words sellers use for a shopper's word", () => {
    const [mobile] = searchTerms("Mobiles!");
    expect(mobile).toEqual(expect.arrayContaining(["mobiles", "mobile", "phone", "smartphone"]));
    expect(searchTerms("chawal")[0]).toContain("rice");
  });

  it("drops filler words and strips symbols", () => {
    expect(searchTerms("buy rice for me")).toEqual([expect.arrayContaining(["rice"])]);
    expect(searchTerms("%_'; drop")).toEqual([expect.arrayContaining(["drop"])]);
    expect(searchTerms("   ")).toEqual([]);
  });
});

describe("catalog search", () => {
  it("finds smartphones for 'mobile' and 'phones'", async () => {
    for (const q of ["mobile", "phones", "Mobile phone"]) {
      const page = await search(q);
      expect(page.total, q).toBeGreaterThan(0);
      expect(page.items.some((i) => /smartphone/i.test(i.title)), q).toBe(true);
    }
  });

  it("needs every word, so 'black rice' lists only black rice", async () => {
    const page = await search("black rice");
    expect(page.total).toBeGreaterThan(0);
    for (const i of page.items) expect(i.title).toMatch(/black rice/i);
  });

  it("does not match a word inside another word ('rice' is not 'price')", async () => {
    const page = await search("rice");
    for (const i of page.items) expect(i.title).not.toMatch(/puan/i);
  });

  it("forgives typos", async () => {
    const page = await search("sticky rce");
    expect(page.items[0]?.title).toMatch(/sticky rice/i);
  });

  it("finds nothing for nonsense instead of everything", async () => {
    expect((await search("xyzqqv")).total).toBe(0);
  });
});

import { beforeAll, describe, expect, it } from "vitest";
import type { SellerInvoice, StaffInvite } from "@toumun/contracts";
import { app } from "../src/app";
import { PdfDocument, rs, textWidth, wrapText } from "../src/lib/pdf";
import { newCustomer, newPhone, ok, place, shop, signIn, type Customer, type Shop, stepUpDone } from "./helpers";

const ADMIN_PHONE = "+919800000300";

/** Checks the file structure a PDF reader relies on: header, every xref offset, stream lengths, startxref, EOF. */
function expectValidPdf(bytes: Uint8Array) {
  const s = Buffer.from(bytes).toString("latin1");
  expect(s.startsWith("%PDF-")).toBe(true);
  expect(s.trimEnd().endsWith("%%EOF")).toBe(true);
  const startxref = Number(/startxref\n(\d+)\n%%EOF\s*$/.exec(s)?.[1]);
  expect(s.slice(startxref, startxref + 4)).toBe("xref");
  const head = /^xref\n0 (\d+)\n/.exec(s.slice(startxref))!;
  const count = Number(head[1]);
  const table = s.slice(startxref + head[0].length).split("\n").slice(0, count);
  expect(table[0]).toBe("0000000000 65535 f ");
  for (let i = 1; i < count; i++) {
    expect(table[i]).toMatch(/^\d{10} 00000 n $/);
    expect(`${table[i]}\n`.length).toBe(20);
    const off = Number(table[i]!.slice(0, 10));
    expect(s.slice(off, off + `${i} 0 obj`.length), `object ${i}`).toBe(`${i} 0 obj`);
  }
  expect(s).toContain(`/Size ${count}`);
  for (const m of s.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
    const start = m.index + m[0].length;
    expect(s.slice(start + Number(m[1]), start + Number(m[1]) + "\nendstream".length)).toBe("\nendstream");
  }
  return s;
}

describe("PDF writer", () => {
  it("writes a valid multi-page file with text, lines, rectangles and a table", () => {
    const doc = new PdfDocument({ title: "Test (with brackets) \\ ₹" });
    doc.text("Hello (world) ₹ 100 — “ok”", 40, 60, { font: "bold", size: 14 });
    doc.line(40, 70, 300, 70);
    doc.rect(40, 80, 100, 20, { fill: [0.9, 0.9, 0.9], stroke: [0, 0, 0] });
    doc.y = 120;
    doc.table(
      [
        { header: "Item", width: 300 },
        { header: "Amount", width: 100, align: "right" },
      ],
      Array.from({ length: 120 }, (_, i) => [{ text: `Row ${i} with a long name that wraps onto a second line in its column`, sub: "SKU-1" }, rs(i * 12345)]),
    );
    expect(doc.pageCount).toBeGreaterThan(2);
    const s = expectValidPdf(doc.toBytes());
    expect(s).toContain("/BaseFont /Helvetica ");
    expect(s).toContain("/BaseFont /Helvetica-Bold ");
    expect(s).toContain("(Hello \\(world\\) Rs. 100 \\227 \\223ok\\224) Tj");
    expect(s).toContain(`/Count ${doc.pageCount}`);
    expect(s).toMatch(/\(Row 119 with a long name[^)]*\) Tj/);
    // Only ASCII in the file apart from the binary marker comment.
    expect([...s.slice(15)].every((ch) => ch.charCodeAt(0) < 128)).toBe(true);
  });

  it("measures and wraps Helvetica text", () => {
    expect(textWidth("i", "regular", 10)).toBeCloseTo(2.22);
    expect(textWidth("W", "bold", 10)).toBeCloseTo(9.44);
    const lines = wrapText("one two three four five six seven", textWidth("one two three", "regular", 10), "regular", 10);
    expect(lines).toEqual(["one two three", "four five six", "seven"]);
    expect(wrapText("Supercalifragilistic", 20, "regular", 10).length).toBeGreaterThan(1);
  });

  it("formats rupees with Indian grouping", () => {
    expect(rs(12345678)).toBe("Rs. 1,23,456.78");
    expect(rs(5)).toBe("Rs. 0.05");
    expect(rs(-100000)).toBe("-Rs. 1,000.00");
  });
});

const get = (path: string, token?: string) => app.request(path, { headers: token ? { authorization: `Bearer ${token}` } : {} });

describe("invoice and statement PDFs", () => {
  let a: Shop;
  let b: Shop;
  let buyer: Customer;
  let other: Customer;
  let sellerOrderId: string;
  let invoiceNo: string;
  let subOrderNo: string;

  beforeAll(async () => {
    [a, b] = await Promise.all([shop(103), shop(106)]);
    [buyer, other] = await Promise.all([newCustomer(), newCustomer()]);
    sellerOrderId = (await place(buyer, [{ variantId: a.variants[0]!.id, qty: 1 }], "cod")).sellerOrderIds[0]!;
    const inv = await ok<SellerInvoice>("seller.invoice", { id: sellerOrderId }, a.token);
    invoiceNo = inv.invoiceNo;
    subOrderNo = inv.subOrderNo;
  });

  it("the shop gets its invoice as a PDF with the invoice number", async () => {
    const r = await get(`/pdf/invoice/${sellerOrderId}`, a.token);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("content-disposition")).toContain(invoiceNo);
    const s = expectValidPdf(new Uint8Array(await r.arrayBuffer()));
    expect(s).toContain(`(${invoiceNo}) Tj`);
    expect(s).toContain(`(${subOrderNo}) Tj`);
    expect(s).toContain("Rs. ");
  });

  it("the customer who placed the order and admins can download it", async () => {
    for (const token of [buyer.token, await signIn(ADMIN_PHONE)]) {
      const r = await get(`/pdf/invoice/${sellerOrderId}`, token);
      expect(r.status).toBe(200);
      expect(Buffer.from(await r.arrayBuffer()).toString("latin1")).toContain(`(${invoiceNo}) Tj`);
    }
  });

  it("nobody else can: other customers, other shops, staff without order access, guests", async () => {
    expect((await get(`/pdf/invoice/${sellerOrderId}`)).status).toBe(401);
    expect((await get(`/pdf/invoice/${sellerOrderId}`, "not-a-token")).status).toBe(401);
    expect((await get(`/pdf/invoice/${sellerOrderId}`, other.token)).status).toBe(404);
    expect((await get(`/pdf/invoice/${sellerOrderId}`, b.token)).status).toBe(404);
    expect((await get(`/pdf/invoice/not-a-uuid`, a.token)).status).toBe(404);
    // A catalogue-only staff member of the same shop can't; a packer can.
    const hire = async (role: "catalog" | "packer") => {
      const phone = newPhone();
      await stepUpDone(a.token);
      await ok<StaffInvite>("staff.invite", { phone, role }, a.token);
      const t = await signIn(phone);
      await ok("staff.me", {}, t);
      return t;
    };
    expect((await get(`/pdf/invoice/${sellerOrderId}`, await hire("catalog"))).status).toBe(404);
    expect((await get(`/pdf/invoice/${sellerOrderId}`, await hire("packer"))).status).toBe(200);
  });

  it("the owner gets an earnings statement for a date range", async () => {
    const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    const r = await get(`/pdf/statement?from=2026-01-01&to=${today}`, a.token);
    expect(r.status).toBe(200);
    const s = expectValidPdf(new Uint8Array(await r.arrayBuffer()));
    expect(s).toContain("(NEIKART EARNINGS STATEMENT) Tj");
    expect(s).toContain(`(${subOrderNo}) Tj`);
    // A range before the order leaves it out; bad ranges are refused.
    const old = Buffer.from(await (await get(`/pdf/statement?from=2020-01-01&to=2020-01-31`, a.token)).arrayBuffer()).toString("latin1");
    expect(old).not.toContain(`(${subOrderNo}) Tj`);
    expect((await get(`/pdf/statement?from=2026-02-01&to=2026-01-01`, a.token)).status).toBe(400);
    expect((await get(`/pdf/statement?from=bad&to=2026-01-01`, a.token)).status).toBe(400);
    expect((await get(`/pdf/statement`)).status).toBe(401);
    expect((await get(`/pdf/statement`, buyer.token)).status).toBe(403);
  });
});

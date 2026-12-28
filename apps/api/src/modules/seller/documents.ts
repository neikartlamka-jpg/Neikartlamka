import type { Context as HonoContext } from "hono";
import { sql } from "drizzle-orm";
import { can, type AdminPermission } from "@toumun/auth";
import { CONDITION_LABEL, sellerCan, type PayoutLine, type SellerInvoice } from "@toumun/contracts";
import { feeRateForLabel, paymentFeeLineLabel, STATUS_LABEL } from "@toumun/domain";
import { formatDate } from "@toumun/utils/date";
import { auth } from "../../auth";
import { db, type Db } from "../../db";
import { INK_2, NAVY, PdfDocument, rs } from "../../lib/pdf";
import { staffHttpSession } from "../../lib/staff-http";
import { readPaymentFeeSetting } from "../../lib/platform-config";
import { PLATFORM_STORE_MESSAGE } from "../../orpc";
import { loadInvoice, payoutLines, sellerMoney } from "./earnings";

const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;

/** The tax invoice (or bill of supply) as an A4 PDF. Same content as seller-web /invoice/[id]. */
export function invoicePdf(inv: SellerInvoice): Uint8Array {
  const taxed = inv.kind === "tax_invoice";
  const doc = new PdfDocument({ title: `${taxed ? "Tax invoice" : "Bill of supply"} ${inv.invoiceNo}`, author: inv.seller.legalName });
  const m = doc.margin;
  const right = doc.width - m;

  doc.text(taxed ? "TAX INVOICE" : "BILL OF SUPPLY", m, doc.y + 9, { font: "bold", size: 9, color: NAVY });
  doc.text(inv.invoiceNo, m, doc.y + 32, { font: "bold", size: 20 });
  doc.text(`Issued ${formatDate(inv.issuedAt)} - Financial year ${inv.financialYear}`, m, doc.y + 48, { size: 9, color: INK_2 });
  const meta: [string, string][] = [
    ["Order", inv.orderNo],
    ["Shop order", inv.subOrderNo],
    ["Order date", formatDate(inv.placedAt)],
    ["Payment", inv.paymentMethod === "cod" ? "Cash on delivery" : "Paid online"],
  ];
  meta.forEach(([k, v], i) => {
    const y = doc.y + 9 + i * 13;
    doc.text(k, right - 220, y, { size: 9, color: INK_2 });
    doc.text(v, right - 140, y, { size: 9, align: "right", width: 140 });
  });
  doc.y += 60;
  doc.line(m, doc.y, right, doc.y, { width: 1.5, color: NAVY });
  doc.y += 14;

  // Seller and buyer side by side.
  const colW = (doc.contentWidth - 20) / 2;
  const top = doc.y;
  const block = (x: number, title: string, name: string, lines: string[]) => {
    doc.y = top;
    doc.text(title.toUpperCase(), x, doc.y + 8, { size: 8, color: INK_2 });
    doc.y += 14;
    doc.paragraph(name, { x, width: colW, font: "bold", size: 10.5 });
    for (const l of lines) doc.paragraph(l, { x, width: colW, size: 9 });
    return doc.y;
  };
  const a = block(m, "Sold by", inv.seller.legalName, [
    ...(inv.seller.shopName !== inv.seller.legalName ? [`Trading as ${inv.seller.shopName}`] : []),
    inv.seller.address,
    `${inv.seller.stateName}, state code ${inv.seller.stateCode}`,
    inv.seller.gstin ? `GSTIN ${inv.seller.gstin}` : "Not registered for GST",
  ]);
  const b = block(m + colW + 20, "Billed and shipped to", inv.buyer.name, [
    inv.buyer.address,
    ...(inv.buyer.phone ? [inv.buyer.phone] : []),
    `Place of supply: ${inv.placeOfSupply}`,
  ]);
  doc.y = Math.max(a, b) + 8;
  doc.rule({ gap: 10 });

  const cols = [
    { header: "Item", width: taxed ? 150 : 210 },
    { header: "HSN", width: 50 },
    { header: "Qty", width: 30, align: "right" as const },
    { header: "Rate", width: 60, align: "right" as const },
    { header: "Discount", width: 55, align: "right" as const },
    { header: "Taxable", width: 60, align: "right" as const },
    ...(taxed
      ? [
          { header: "CGST", width: 50, align: "right" as const },
          { header: "SGST", width: 50, align: "right" as const },
        ]
      : []),
    { header: "Amount", width: 60, align: "right" as const },
  ];
  doc.table(
    cols,
    inv.items.map((i) => [
      {
        text: i.title,
        font: "bold" as const,
        sub: [
          `${i.variantLabel ? `${i.variantLabel} - ` : ""}${i.sku}`,
          i.condition ? `Second hand - ${CONDITION_LABEL[i.condition]}` : i.secondHand ? "Second hand" : "",
        ]
          .filter(Boolean)
          .join("\n"),
      },
      i.hsnCode ?? "-",
      String(i.qty),
      rs(i.unitPricePaise),
      i.discountPaise > 0 ? `-${rs(i.discountPaise)}` : "-",
      rs(i.taxablePaise),
      ...(taxed
        ? [
            { text: rs(i.cgstPaise), sub: pct(i.gstRateBps / 2) },
            { text: rs(i.sgstPaise), sub: pct(i.gstRateBps / 2) },
          ]
        : []),
      { text: rs(i.totalPaise), font: "bold" as const },
    ]),
  );
  doc.y += 10;
  doc.totals([
    { label: "Taxable value", value: rs(inv.taxablePaise) },
    ...(taxed
      ? [
          { label: "CGST", value: rs(inv.cgstPaise) },
          { label: "SGST", value: rs(inv.sgstPaise) },
        ]
      : []),
    { label: "Invoice total", value: rs(inv.totalPaise), bold: true },
  ]);
  doc.y += 18;
  doc.ensure(60);
  doc.rule({ gap: 8 });
  doc.paragraph(
    `Prices include GST. ${
      taxed ? "Tax is not payable on reverse charge." : "The seller is not registered for GST, so no tax is charged on this bill."
    } Delivery is a separate service by NEIKart and is not part of this invoice.`,
    { size: 8, color: INK_2 },
  );
  doc.y += 3;
  doc.paragraph("Sold through NEIKart, Churachandpur, Manipur. This is a computer-generated invoice and needs no signature.", {
    size: 8,
    color: INK_2,
  });
  return doc.toBytes();
}

/** Orders that ended without a sale: the shop earns nothing on them (same rule as seller-web lib/statement.ts). */
const LOST = new Set(["cancelled", "rejected", "refunded", "rto_delivered"]);
const netOf = (l: PayoutLine) => (LOST.has(l.status) ? 0 : Math.max(0, l.payablePaise - l.refundAdjustmentPaise));

export interface StatementData {
  shopName: string;
  legalName: string;
  address: string;
  gstin: string | null;
  panLast4: string | null;
  from: string;
  to: string;
  balancePaise: number;
  lines: PayoutLine[];
  /** The payment fee rate today (bps), printed when no order in the period had a fee. */
  currentFeeBps?: number;
}

/** The earnings statement for a date range as an A4 PDF. Same columns as seller-web /statement. */
export function statementPdf(s: StatementData): Uint8Array {
  const doc = new PdfDocument({ title: `NEIKart earnings statement ${s.from} to ${s.to}`, author: s.legalName });
  const m = doc.margin;
  const right = doc.width - m;
  const sum = (f: (l: PayoutLine) => number) => s.lines.reduce((n, l) => n + (LOST.has(l.status) ? 0 : f(l)), 0);
  const t = {
    sale: sum((l) => l.grossPaise),
    discount: sum((l) => l.discountFundedPaise),
    commission: sum((l) => l.commissionPaise),
    taxes: sum((l) => l.taxesPaise),
    fee: sum((l) => l.paymentFeePaise),
    refunds: s.lines.reduce((n, l) => n + l.refundAdjustmentPaise, 0),
    net: s.lines.reduce((n, l) => n + netOf(l), 0),
  };

  doc.text("NEIKART EARNINGS STATEMENT", m, doc.y + 9, { font: "bold", size: 9, color: NAVY });
  doc.text(s.shopName, m, doc.y + 30, { font: "bold", size: 18 });
  doc.y += 40;
  const headTop = doc.y;
  if (s.legalName !== s.shopName) doc.paragraph(s.legalName, { size: 9, color: INK_2, width: 300 });
  doc.paragraph(s.address, { size: 9, color: INK_2, width: 300 });
  const ids = [s.gstin ? `GSTIN ${s.gstin}` : null, s.panLast4 ? `PAN ending ${s.panLast4}` : null].filter(Boolean).join(" - ");
  if (ids) doc.paragraph(ids, { size: 9, color: INK_2, width: 300 });
  const meta: [string, string][] = [
    ["Period", `${formatDate(`${s.from}T00:00:00+05:30`)} to ${formatDate(`${s.to}T00:00:00+05:30`)}`],
    ["Printed", formatDate(new Date())],
    ["Owed to you now", rs(s.balancePaise)],
  ];
  meta.forEach(([k, v], i) => {
    const y = headTop - 22 + i * 13;
    doc.text(k, right - 230, y, { size: 9, color: INK_2 });
    doc.text(v, right - 150, y, { size: 9, align: "right", width: 150, font: i === 2 ? "bold" : "regular" });
  });
  doc.y = Math.max(doc.y, headTop + 20) + 6;
  doc.line(m, doc.y, right, doc.y, { width: 1.5, color: NAVY });
  doc.y += 14;

  doc.text("Summary", m, doc.y + 10, { font: "bold", size: 11 });
  doc.y += 16;
  const minus = (p: number) => (p > 0 ? `-${rs(p)}` : "-");
  const rows: [string, string, boolean][] = [
    ["Sales", rs(t.sale), false],
    ["Discounts you funded", minus(t.discount), false],
    ["Commission", minus(t.commission), false],
    ["GST on commission, TCS and TDS", minus(t.taxes), false],
    [paymentFeeLineLabel(feeRateForLabel(s.lines.map((l) => l.paymentFeeBps), s.currentFeeBps ?? 0)), minus(t.fee), false],
    ["Refund adjustments", minus(t.refunds), false],
    ["You earned", rs(t.net), true],
  ];
  for (const [k, v, bold] of rows) {
    if (bold) doc.line(m, doc.y, m + 260, doc.y, { color: INK_2 });
    doc.text(k, m, doc.y + 12, { size: 9.5, font: bold ? "bold" : "regular", color: bold ? undefined : INK_2 });
    doc.text(v, m, doc.y + 12, { size: 9.5, font: bold ? "bold" : "regular", align: "right", width: 260 });
    doc.y += 16;
  }
  doc.y += 10;
  doc.rule({ gap: 10 });
  doc.text(`Orders (${s.lines.length})`, m, doc.y + 10, { font: "bold", size: 11 });
  doc.y += 18;
  if (s.lines.length === 0) {
    doc.paragraph("No orders in this period.", { size: 9, color: INK_2 });
  } else {
    doc.table(
      [
        { header: "Order", width: 80 },
        { header: "Date", width: 48 },
        { header: "Status", width: 50 },
        { header: "Sale", width: 50, align: "right" },
        { header: "Discount funded", width: 44, align: "right" },
        { header: "Commission", width: 48, align: "right" },
        { header: "Taxes", width: 36, align: "right" },
        { header: "Payment fee + GST", width: 44, align: "right" },
        { header: "Refund adj.", width: 40, align: "right" },
        { header: "You get", width: 48, align: "right" },
        { header: "Paid out", width: 27 },
      ],
      s.lines.map((l) => [
        l.subOrderNo,
        formatDate(l.date),
        STATUS_LABEL[l.status],
        rs(l.grossPaise).replace("Rs. ", ""),
        l.discountFundedPaise ? rs(l.discountFundedPaise).replace("Rs. ", "") : "-",
        rs(l.commissionPaise).replace("Rs. ", ""),
        rs(l.taxesPaise).replace("Rs. ", ""),
        l.paymentFeePaise ? rs(l.paymentFeePaise).replace("Rs. ", "") : "-",
        l.refundAdjustmentPaise ? rs(l.refundAdjustmentPaise).replace("Rs. ", "") : "-",
        { text: rs(netOf(l)).replace("Rs. ", ""), font: "bold" },
        l.settled ? "Yes" : "No",
      ]),
      { size: 7.5, zebra: true },
    );
    doc.y += 6;
    doc.paragraph("Amounts in Indian rupees (Rs.).", { size: 8, color: INK_2 });
  }
  return doc.toBytes();
}

// ---------------------------------------------------------------------------------------------------------------
// HTTP routes (session cookie or bearer token). The websites proxy these with the visitor's cookie; the apps call them.

export const pdfResponse = (bytes: Uint8Array, filename: string) =>
  new Response(Buffer.from(bytes), {
    headers: {
      "content-type": "application/pdf",
      "content-length": String(bytes.byteLength),
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
export const jsonError = (status: number, message: string) => Response.json({ message }, { status });
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export async function sessionUser(c: HonoContext) {
  const s = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
  if (!s) return null;
  const r = await db.execute<{ id: string; role: string; banned: boolean }>(sql`select id, role, banned from users where id = ${s.user.id}`);
  const u = r.rows[0];
  return u && !u.banned ? u : null;
}

/** Who may download a shop order's invoice: that shop's staff with order access, the customer who placed it, admins (and own-store staff for own-store orders). */
async function mayReadInvoice(
  d: Db,
  user: { id: string; role: string },
  sellerOrderId: string,
  // Staff access also needs a live admin session that passed the second step (lib/staff-http.ts, as requireStaff).
  staffOk: (permission: AdminPermission) => Promise<boolean>,
): Promise<boolean> {
  if (can(user.role, "orders.view") && (await staffOk("orders.view"))) return true;
  const r = await d.execute<{ customer_id: string; member_role: string | null; own_store: boolean }>(sql`
    select o.user_id as customer_id,
      (select m.role from seller_members m where m.seller_id = so.seller_id and m.user_id = ${user.id}) as member_role,
      (select se.is_platform_owned from sellers se where se.id = so.seller_id) as own_store
    from seller_orders so join orders o on o.id = so.order_id where so.id = ${sellerOrderId}`);
  const x = r.rows[0];
  if (!x) return false;
  // Staff who run the own store (catalog.manage, phase2plan.md 4.18) print its invoices from the packing queue.
  if (x.own_store && can(user.role, "catalog.manage") && (await staffOk("catalog.manage"))) return true;
  return x.customer_id === user.id || sellerCan(x.member_role, "orders");
}

/** GET /pdf/invoice/:id — the invoice for one shop order (seller_orders.id). */
export async function invoicePdfRoute(c: HonoContext) {
  const user = await sessionUser(c);
  if (!user) return jsonError(401, "Please sign in to download this invoice.");
  const id = c.req.param("id") ?? "";
  // Not found and not yours look the same, so order ids can't be probed.
  const staffOk = async (permission: AdminPermission) => (await staffHttpSession(c, db, permission)).ok;
  if (!UUID_RE.test(id) || !(await mayReadInvoice(db, user, id, staffOk))) return jsonError(404, "Invoice not found.");
  const found = await db.transaction((tx) => loadInvoice(tx, id));
  if (!found) return jsonError(404, "This order has no invoice. Unpaid, cancelled and rejected orders aren't invoiced.");
  return pdfResponse(invoicePdf(found.invoice), `neikart-invoice-${found.invoice.invoiceNo}.pdf`);
}

const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

/**
 * GET /pdf/statement?from=YYYY-MM-DD&to=YYYY-MM-DD (or ?month=YYYY-MM) — the shop's earnings statement.
 * Shop members whose role includes payouts (the owner).
 */
export async function statementPdfRoute(c: HonoContext) {
  const user = await sessionUser(c);
  if (!user) return jsonError(401, "Please sign in to download your statement.");
  const r = await db.execute<{ seller_id: string; store_id: string; role: string; status: string; is_platform_owned: boolean }>(sql`
    select m.seller_id, st.id as store_id, m.role, se.status, se.is_platform_owned from seller_members m join sellers se on se.id = m.seller_id
    join stores st on st.seller_id = se.id and st.deleted_at is null
    where m.user_id = ${user.id} order by se.is_platform_owned, (m.role = 'owner') desc, st.created_at limit 1`);
  const mem = r.rows[0];
  if (!mem || (mem.status !== "active" && mem.status !== "suspended")) return jsonError(403, "This account isn't linked to a live shop.");
  if (mem.is_platform_owned) return jsonError(403, PLATFORM_STORE_MESSAGE);
  if (!sellerCan(mem.role, "payouts")) return jsonError(403, "Your role in this shop can't see earnings. Ask the shop owner.");

  const month = c.req.query("month");
  let from = c.req.query("from") ?? "";
  let to = c.req.query("to") ?? "";
  if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    from = `${month}-01`;
    const [y, mo] = month.split("-").map(Number) as [number, number];
    to = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
  }
  if (!from && !to) {
    to = istToday();
    from = `${to.slice(0, 8)}01`;
  }
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to)))
    return jsonError(400, "Choose a start and end date.");
  if (from > to) return jsonError(400, "The start date is after the end date.");
  if (Date.parse(to) - Date.parse(from) > 366 * 86_400_000) return jsonError(400, "Choose a period of a year or less.");

  const [lines, acct, money, fee] = await Promise.all([
    payoutLines(db, mem.seller_id, mem.store_id, { from, to }),
    db.execute<{ name: string; legal_name: string; gstin: string | null; pan_last4: string | null; address: string }>(sql`
      select st.name, se.legal_name, se.gstin, se.pan_last4, concat_ws(', ', st.line1, st.locality, st.city, st.pincode) as address
      from stores st join sellers se on se.id = st.seller_id where st.id = ${mem.store_id}`),
    sellerMoney(db, mem.seller_id),
    readPaymentFeeSetting(db),
  ]);
  const a = acct.rows[0]!;
  const bytes = statementPdf({
    shopName: a.name,
    legalName: a.legal_name,
    address: a.address,
    gstin: a.gstin,
    panLast4: a.pan_last4,
    from,
    to,
    balancePaise: money.owedNowPaise,
    lines,
    currentFeeBps: fee.policy === "seller" ? fee.bps : 0,
  });
  return pdfResponse(bytes, `neikart-statement-${from}-to-${to}.pdf`);
}

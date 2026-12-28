import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { REPORT_IDS, type ExportRow, type ReportResult } from "@toumun/contracts";
import { db } from "../src/db";
import { buildQueuedExports, exportKind } from "../src/lib/exports";
import { previousRange, reportDef, runReport } from "../src/modules/admin/reports";
import {
  expectBooksAndStockConsistent,
  expectError,
  newCustomer,
  newPhone,
  ok,
  place,
  q,
  rpc,
  shop,
  signIn,
  type Shop,
} from "./helpers";

/**
 * Reports (phase2plan.md 4.14): totals match raw SQL, staff test accounts are left out, the previous period is the
 * same length just before, every report downloads as CSV / Excel / PDF, and only roles with reports.view see them.
 */

const OWNER_PHONE = "+919800000300";
const IST_TODAY = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function staff(role: string) {
  const phone = newPhone();
  const token = await signIn(phone);
  await q(`update users set role = $1, name = $2 where phone_number = $3`, [
    role,
    `Test ${role}`,
    phone,
  ]);
  return token;
}

let owner: string;
let a: Shop;
const line = (s: Shop) => [...s.variants].sort((x, y) => y.available - x.available)[0]!;
let today: string;
let week: { from: string; to: string };
let movedOrderId: string;
let testOrderId: string;

/** Raw SQL for what "Sales" means in every report, written out independently of the report code. */
async function rawSales(from: string, to: string, includeTestUsers = false) {
  const [r] = await q<{ orders: number; sales: string; commission: string }>(
    `select count(distinct so.order_id)::int as orders, coalesce(sum(so.total_paise), 0) as sales, coalesce(sum(so.commission_paise), 0) as commission
     from seller_orders so join orders o on o.id = so.order_id left join users u on u.id = o.user_id
     where so.status not in ('payment_pending', 'cancelled', 'rejected') and ($3::boolean or not coalesce(u.is_test_user, false))
       and (so.created_at at time zone 'Asia/Kolkata')::date between $1::date and $2::date`,
    [from, to, includeTestUsers],
  );
  return { orders: r!.orders, sales: Number(r!.sales), commission: Number(r!.commission) };
}

const headline = (r: ReportResult, key: string) => r.headline.find((h) => h.key === key)!;

beforeAll(async () => {
  owner = await signIn(OWNER_PHONE);
  a = await shop(105);
  today = IST_TODAY();
  week = { from: addDays(today, -6), to: today };
  // Three real customers and one staff test account each place a cash-on-delivery order today.
  for (let i = 0; i < 3; i++) {
    const c = await newCustomer();
    const p = await place(c, [{ variantId: line(a).id, qty: 1 + i }], "cod");
    if (i === 0) movedOrderId = p.orderId;
  }
  const t = await newCustomer();
  await q(`update users set is_test_user = true where id = $1`, [t.userId]);
  testOrderId = (await place(t, [{ variantId: line(a).id, qty: 2 }], "cod")).orderId;
  // One order moved back 8 days: it belongs to the previous 7-day period, not this one.
  await q(`update seller_orders set created_at = now() - interval '8 days' where order_id = $1`, [
    movedOrderId,
  ]);
});

afterAll(async () => {
  await expectBooksAndStockConsistent();
});

describe("who can see reports", () => {
  it("reports.view: finance, catalogue, admin and the owner; support is refused", async () => {
    const input = { report: "sales_by_day", from: today, to: today };
    for (const role of ["finance", "catalog", "admin"])
      expect((await rpc("admin.reports.run", input, await staff(role))).status, role).toBe(200);
    expect((await rpc("admin.reports.run", input, owner)).status).toBe(200);
    expectError(await rpc("admin.reports.run", input, await staff("support")), "FORBIDDEN");
    expectError(await rpc("admin.reports.run", input, (await newCustomer()).token), "FORBIDDEN");
    expectError(await rpc("admin.reports.run", input), "UNAUTHORIZED");
  });

  it("refuses backwards ranges, ranges over a year and unknown reports", async () => {
    expectError(
      await rpc(
        "admin.reports.run",
        { report: "sales_by_day", from: today, to: addDays(today, -1) },
        owner,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.reports.run",
        { report: "sales_by_day", from: addDays(today, -400), to: today },
        owner,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc("admin.reports.run", { report: "everything", from: today, to: today }, owner),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.reports.run",
        { report: "sales_by_day", from: "yesterday", to: today },
        owner,
      ),
      "BAD_REQUEST",
    );
  });
});

describe("numbers", () => {
  it("sales by day: totals match raw SQL and leave out staff test accounts", async () => {
    const r = await ok<ReportResult>(
      "admin.reports.run",
      { report: "sales_by_day", ...week },
      owner,
    );
    const raw = await rawSales(week.from, week.to);
    expect(headline(r, "sales").value).toBe(raw.sales);
    expect(headline(r, "orders").value).toBe(raw.orders);
    expect(headline(r, "commission").value).toBe(raw.commission);
    expect(r.totals).toMatchObject({
      sales: raw.sales,
      orders: raw.orders,
      commission: raw.commission,
    });
    expect(r.rows).toHaveLength(7);
    expect(r.rows[0]!.cells.date).toBe(today); // newest first
    expect(r.chart?.points.at(-1)?.date).toBe(today); // chart runs oldest → newest
    // The test account's order is real in the database but not in the report.
    const withTest = await rawSales(week.from, week.to, true);
    const [t] = await q<{ total: string }>(
      `select sum(total_paise) as total from seller_orders where order_id = $1`,
      [testOrderId],
    );
    // Other files in the same run may leave their own test-account orders, so compare with every one of them.
    const [tt] = await q<{ total: string; n: number }>(
      `select coalesce(sum(so.total_paise), 0) as total, count(distinct so.order_id)::int as n
       from seller_orders so join orders o on o.id = so.order_id join users u on u.id = o.user_id
       where u.is_test_user and so.status not in ('payment_pending', 'cancelled', 'rejected')
         and (so.created_at at time zone 'Asia/Kolkata')::date between $1::date and $2::date`,
      [week.from, week.to],
    );
    expect(Number(tt!.total)).toBeGreaterThanOrEqual(Number(t!.total));
    expect(withTest.sales - raw.sales).toBe(Number(tt!.total));
    expect(headline(r, "orders").value).toBe(withTest.orders - tt!.n);
  });

  it("compares with the period of the same length just before", async () => {
    expect(previousRange(week)).toEqual({ from: addDays(today, -13), to: addDays(today, -7) });
    expect(previousRange({ from: "2026-03-01", to: "2026-03-31" })).toEqual({
      from: "2026-01-29",
      to: "2026-02-28",
    });
    const r = await ok<ReportResult>(
      "admin.reports.run",
      { report: "sales_by_day", ...week, compare: true },
      owner,
    );
    expect(r.previous).toEqual(previousRange(week));
    const prev = await rawSales(r.previous!.from, r.previous!.to);
    const [moved] = await q<{ total: string }>(
      `select sum(total_paise) as total from seller_orders where order_id = $1`,
      [movedOrderId],
    );
    expect(prev.sales).toBeGreaterThanOrEqual(Number(moved!.total));
    expect(headline(r, "sales").previous).toBe(prev.sales);
    expect(headline(r, "orders").previous).toBe(prev.orders);
    const off = await ok<ReportResult>(
      "admin.reports.run",
      { report: "sales_by_day", ...week, compare: false },
      owner,
    );
    expect(off.previous).toBeNull();
    expect(off.headline.every((h) => h.previous === null)).toBe(true);
  });

  it("every report runs, and its totals are the sums of its rows", async () => {
    const range = { from: addDays(today, -30), to: today };
    for (const id of REPORT_IDS) {
      const r = await runReport(db, id, range);
      expect(r.report).toBe(id);
      expect(r.columns.length).toBeGreaterThan(1);
      expect(r.headline.length).toBeGreaterThan(1);
      for (const c of r.columns.filter((c) => c.total)) {
        if (!r.totals || !(c.key in r.totals)) continue;
        const sum = r.rows.reduce((s, x) => s + (Number(x.cells[c.key]) || 0), 0);
        if (!r.truncated) expect(r.totals[c.key], `${id}.${c.key}`).toBe(sum);
      }
      for (const row of r.rows)
        for (const c of r.columns) expect(c.key in row.cells, `${id} ${c.key}`).toBe(true);
    }
  });

  it("item-level reports add up to the same item sales, by category, by product and by shop", async () => {
    const range = { from: addDays(today, -30), to: today };
    const [raw] = await q<{ s: string; c: string }>(
      `select coalesce(sum(oi.line_total_paise - oi.discount_paise), 0) as s, coalesce(sum(oi.commission_paise), 0) as c
       from order_items oi join seller_orders so on so.id = oi.seller_order_id join orders o on o.id = so.order_id left join users u on u.id = o.user_id
       where not coalesce(u.is_test_user, false) and so.status not in ('payment_pending', 'cancelled', 'rejected')
         and (so.created_at at time zone 'Asia/Kolkata')::date between $1::date and $2::date`,
      [range.from, range.to],
    );
    const cat = await runReport(db, "sales_by_category", range);
    const top = await runReport(db, "top_products", range);
    const com = await runReport(db, "commission_by_seller", range);
    const comCat = await runReport(db, "commission_by_category", range);
    expect(cat.totals?.item_sales).toBe(Number(raw!.s));
    expect(top.totals?.item_sales).toBe(Number(raw!.s));
    expect(com.totals?.item_sales).toBe(Number(raw!.s));
    expect(comCat.totals?.commission).toBe(Number(raw!.c));
    expect(com.totals?.commission).toBe(Number(raw!.c));
  });

  it("second-hand sales are their own line", async () => {
    const [cat] = await q<{ path: string }>(
      `select path::text as path from categories where is_second_hand and depth = 1 limit 1`,
    );
    expect(cat).toBeTruthy();
    // Put one of today's items in the second-hand category for this check, then put it back.
    const [item] = await q<{ id: string; category_path: string; s: string }>(
      `select oi.id, oi.category_path, oi.line_total_paise - oi.discount_paise as s from order_items oi join seller_orders so on so.id = oi.seller_order_id
       join orders o on o.id = so.order_id where o.id <> $1 and o.id <> $2 and so.status = 'confirmed' and (so.created_at at time zone 'Asia/Kolkata')::date = $3::date
         and not exists (select 1 from categories c where c.is_second_hand and oi.category_path::ltree <@ c.path) limit 1`,
      [movedOrderId, testOrderId, today],
    );
    // Other files may have sold real second-hand items today: the line must grow by exactly this item.
    const catBefore = await runReport(db, "sales_by_category", { from: today, to: today });
    const secondBefore = Number(catBefore.rows.find((x) => x.id === cat!.path)?.cells.item_sales ?? 0);
    const dayBefore = await runReport(db, "sales_by_day", { from: today, to: today });
    const dayCellBefore = Number(dayBefore.rows[0]?.cells.second_hand ?? 0);
    const headlineBefore = Number(headline(dayBefore, "second_hand").value ?? 0);
    await q(`update order_items set category_path = $1 where id = $2`, [cat!.path, item!.id]);
    try {
      const r = await runReport(db, "sales_by_category", { from: today, to: today });
      const second = r.rows.find((x) => x.id === cat!.path)!;
      expect(second.emphasis).toBe(true);
      expect(second.cells.category).toMatch(/second-hand/);
      expect(second.cells.item_sales).toBe(secondBefore + Number(item!.s));
      const day = await runReport(db, "sales_by_day", { from: today, to: today });
      expect(day.rows[0]!.cells.second_hand).toBe(dayCellBefore + Number(item!.s));
      expect(headline(day, "second_hand").value).toBe(headlineBefore + Number(item!.s));
    } finally {
      await q(`update order_items set category_path = $1 where id = $2`, [
        item!.category_path,
        item!.id,
      ]);
    }
  });

  it("orders funnel and cancellations count today's orders", async () => {
    const f = await runReport(db, "orders_funnel", { from: today, to: today });
    const [raw] = await q<{ n: number }>(
      `select count(*)::int as n from seller_orders so join orders o on o.id = so.order_id left join users u on u.id = o.user_id
       where not coalesce(u.is_test_user, false) and (so.created_at at time zone 'Asia/Kolkata')::date = $1::date`,
      [today],
    );
    expect(f.rows.find((x) => x.id === "placed")!.cells.count).toBe(raw!.n);
    const counts = f.rows.filter((x) => x.id !== "lost").map((x) => Number(x.cells.count));
    expect([...counts].sort((x, y) => y - x)).toEqual(counts); // never grows down the funnel
    const pay = await runReport(db, "payment_mix", { from: today, to: today });
    expect(pay.rows.find((x) => x.id === "cod")).toBeTruthy();
    expect(headline(pay, "cod_share").value).toBeGreaterThan(0);
  });

  it("new and returning customers: today's three new buyers are new", async () => {
    const r = await runReport(db, "customers", { from: today, to: today });
    const [raw] = await q<{ n: number }>(
      `select count(distinct o.user_id)::int as n from seller_orders so join orders o on o.id = so.order_id left join users u on u.id = o.user_id
       where not coalesce(u.is_test_user, false) and so.status not in ('payment_pending', 'cancelled', 'rejected') and (so.created_at at time zone 'Asia/Kolkata')::date = $1::date`,
      [today],
    );
    expect(headline(r, "customers").value).toBe(raw!.n);
    expect(Number(headline(r, "new").value) + Number(headline(r, "returning").value)).toBe(raw!.n);
  });

  it("own store: margin only where the purchase cost is known; stock value has no previous period", async () => {
    const r = await runReport(db, "own_store", { from: addDays(today, -30), to: today });
    for (const row of r.rows) {
      if (row.cells.cost == null) expect(row.cells.margin).toBeNull();
      else expect(row.cells.margin).toBe(Number(row.cells.sales_ex_gst) - Number(row.cells.cost));
    }
    expect(headline(r, "stock_price").previous).toBeNull();
    const [raw] = await q<{ v: string }>(
      `select coalesce(sum(i.on_hand * v.price_paise), 0) as v from inventory i join product_variants v on v.id = i.variant_id join products p on p.id = v.product_id
       join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id where se.is_platform_owned and p.deleted_at is null and v.deleted_at is null`,
    );
    expect(headline(r, "stock_price").value).toBe(Number(raw!.v));
  });
});

describe("downloads", () => {
  it("every report is an export kind with CSV, Excel and PDF", async () => {
    const kinds = await ok<{ kind: string; formats: string[] }[]>("admin.exports.kinds", {}, owner);
    for (const id of REPORT_IDS) {
      expect(kinds.find((k) => k.kind === `report_${id}`)?.formats, id).toEqual([
        "csv",
        "xlsx",
        "pdf",
      ]);
      expect(exportKind(`report_${id}`)?.permission).toBe("reports.view");
      expect(reportDef(id).description).toMatch(/^[A-Z].+\.$/);
    }
  });

  it("each report builds in all three formats, with the same row count as the screen", async () => {
    const params = { from: week.from, to: week.to };
    const ids: { id: string; report: string }[] = [];
    for (const report of REPORT_IDS)
      for (const format of ["csv", "xlsx", "pdf"] as const) {
        // Five at a time per person: build as we go.
        const created = await ok<ExportRow>(
          "admin.exports.create",
          { kind: `report_${report}`, format, params },
          owner,
        );
        ids.push({ id: created.id, report });
        await buildQueuedExports(db, 20);
      }
    const rows = await q<{
      id: string;
      status: string;
      row_count: number;
      error: string | null;
      title: string;
      format: string;
    }>(
      `select id, status, row_count, error, title, format from exports where id = any($1::uuid[])`,
      [ids.map((x) => x.id)],
    );
    expect(rows).toHaveLength(REPORT_IDS.length * 3);
    for (const x of rows) {
      expect(x, JSON.stringify(x)).toMatchObject({ status: "ready", error: null });
      const report = ids.find((i) => i.id === x.id)!.report as (typeof REPORT_IDS)[number];
      const screen = await runReport(db, report, params, false);
      expect(x.row_count, `${report} ${x.format}`).toBe(screen.rows.length);
      expect(x.title).toContain(", ");
    }
  });

  it("bad periods are refused before anything is queued; roles without reports.view can't download", async () => {
    expectError(
      await rpc(
        "admin.exports.create",
        {
          kind: "report_sales_by_day",
          format: "xlsx",
          params: { from: today, to: addDays(today, -3) },
        },
        owner,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.exports.create",
        { kind: "report_sales_by_day", format: "xlsx", params: { from: today } },
        owner,
      ),
      "BAD_REQUEST",
    );
    expectError(
      await rpc(
        "admin.exports.create",
        { kind: "report_sales_by_day", format: "csv", params: week },
        await staff("support"),
      ),
      "FORBIDDEN",
    );
    const finance = await staff("finance");
    expect(
      (
        await rpc(
          "admin.exports.create",
          { kind: "report_sales_by_day", format: "csv", params: week },
          finance,
        )
      ).status,
    ).toBe(200);
    await buildQueuedExports(db, 20);
  });
});

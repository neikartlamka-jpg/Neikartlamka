import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fc from "fast-check";
import type { ApprovalRow, CommissionCalcResult, CommissionRuleRow } from "@toumun/contracts";
import { commissionFor, sellerPayable, type CommissionRule } from "@toumun/domain";
import { expectError, newCustomer, newPhone, ok, place, q, rpc, shop, signIn, type Shop } from "./helpers";

/** Commission rules (phase2plan.md 4.7): overlap refused, calculator = checkout math, two people, new orders only. */

const OWNER_PHONE = "+919800000300";

async function staff(role: string) {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1, name = $2 where phone_number = $3 returning id`, [
    role,
    `Commission ${role}`,
    phone,
  ]);
  return { token, id: u!.id };
}

type Staff = Awaited<ReturnType<typeof staff>>;
let owner: string;
let admin: Staff;
let admin2: Staff;
let finance: Staff;
let support: Staff;
let catalog: Staff;
let books: Shop;
let bookPath: string;

type Rules = { items: CommissionRuleRow[]; counts: Record<string, number>; canManage: boolean };
const rulesFor = (token: string, status: "current" | "pending" | "retired" | "all" = "all") =>
  ok<Rules>("admin.commission.rules", { status, sellerId: books.sellerId }, token);

beforeAll(async () => {
  owner = await signIn(OWNER_PHONE);
  [admin, admin2, finance, support, catalog] = [
    await staff("admin"),
    await staff("admin"),
    await staff("finance"),
    await staff("support"),
    await staff("catalog"),
  ];
  books = await shop(108);
  const [c] = await q<{ path: string }>(
    `select c.path::text as path from products p join categories c on c.id = p.category_id where p.id = $1`,
    [books.variants[0]!.productId],
  );
  bookPath = c!.path;
});

afterAll(async () => {
  // Leave the shared test database as it was for later files: this file's rules only touch shop 108.
  await q(`update approval_requests set status = 'cancelled' where kind = 'commission_change' and status = 'pending'`);
  await q(`update commission_rules set status = 'retired' where seller_id = $1 and status <> 'retired'`, [books.sellerId]);
});

describe("who may see and change commission (phase2plan.md 3)", () => {
  it("finance, admins and the owner can read rules and use the calculator; support and catalogue can't", async () => {
    for (const t of [finance.token, admin.token, owner]) {
      expect((await rpc("admin.commission.rules", {}, t)).status).toBe(200);
      expect((await rpc("admin.commission.calculate", { saleValuePaise: 100_000, categoryPath: bookPath }, t)).status).toBe(200);
    }
    for (const t of [support.token, catalog.token]) {
      expectError(await rpc("admin.commission.rules", {}, t), "FORBIDDEN");
      expectError(await rpc("admin.commission.calculate", { saleValuePaise: 100_000, categoryPath: bookPath }, t), "FORBIDDEN");
    }
    expect((await rulesFor(finance.token)).canManage).toBe(false);
    expect((await rulesFor(admin.token)).canManage).toBe(true);
  });

  it("only admins and the owner can propose, end or withdraw", async () => {
    const input = { rule: { scope: "seller", sellerId: "018f4e2a-7c1b-7000-8000-000000000001", percentBps: 100 }, reason: "Testing access" };
    for (const t of [finance.token, support.token, catalog.token]) {
      expectError(await rpc("admin.commission.propose", input, t), "FORBIDDEN");
      expectError(await rpc("admin.commission.end", { id: "018f4e2a-7c1b-7000-8000-000000000001", reason: "x x x" }, t), "FORBIDDEN");
      expectError(await rpc("admin.commission.withdraw", { approvalId: "018f4e2a-7c1b-7000-8000-000000000001" }, t), "FORBIDDEN");
    }
  });
});

describe("rules are checked before anyone is asked", () => {
  const base = () => ({ scope: "seller_category", sellerId: books.sellerId, categoryPath: bookPath, percentBps: 700 });
  it.each([
    [{ scope: "promotion", percentBps: 100 }, /end date/],
    [{ scope: "platform", categoryPath: "grocery", percentBps: 100 }, /applies to everything/],
    [{ scope: "category", percentBps: 100 }, /category/],
    [{ scope: "seller", percentBps: 100 }, /shop/],
  ])("refuses an incomplete rule %#", async (rule, msg) => {
    const r = await rpc("admin.commission.propose", { rule, reason: "Checking validation" }, admin.token);
    expectError(r, "BAD_REQUEST");
    expect(r.message).toMatch(msg);
  });

  it("refuses a start in the past, an end before the start, and min above max", async () => {
    const past = new Date(Date.now() - 3_600_000).toISOString();
    expect((await rpc("admin.commission.propose", { rule: { ...base(), validFrom: past }, reason: "Back-dating" }, admin.token)).message).toMatch(/past/);
    const from = new Date(Date.now() + 86_400_000).toISOString();
    const r2 = await rpc("admin.commission.propose", { rule: { ...base(), validFrom: from, validTo: new Date().toISOString() }, reason: "Bad dates" }, admin.token);
    expect(r2.message).toMatch(/after the start/);
    const r3 = await rpc("admin.commission.propose", { rule: { ...base(), minPaise: 500, maxPaise: 100 }, reason: "Bad caps" }, admin.token);
    expect(r3.message).toMatch(/minimum and maximum/);
    // Over 50% is refused by the contract.
    expectError(await rpc("admin.commission.propose", { rule: { ...base(), percentBps: 6000 }, reason: "Too much" }, admin.token), "BAD_REQUEST");
  });

  it("a reason is required", async () => {
    expectError(await rpc("admin.commission.propose", { rule: base(), reason: "" }, admin.token), "BAD_REQUEST");
  });
});

describe("a change needs a second person and only affects orders placed after it starts", () => {
  let firstRuleId: string;

  it("a new rule waits for approval; the person who asked can't approve it", async () => {
    const res = await ok<{ ruleId: string; approvalId: string }>(
      "admin.commission.propose",
      { rule: { scope: "seller", sellerId: books.sellerId, percentBps: 1200, note: "Books shop rate" }, reason: "Agreed with the shop" },
      admin.token,
    );
    firstRuleId = res.ruleId;
    const pending = await rulesFor(admin.token, "pending");
    const row = pending.items.find((r) => r.id === res.ruleId)!;
    expect(row.status).toBe("pending_approval");
    expect(row.live).toBe(false);
    expect(row.pendingMine).toBe(true);
    expect(row.pendingApprovalId).toBe(res.approvalId);
    // Not used by the calculator (or checkout) yet.
    const calc = await ok<CommissionCalcResult>(
      "admin.commission.calculate",
      { saleValuePaise: 100_000, categoryPath: bookPath, sellerId: books.sellerId },
      admin.token,
    );
    expect(calc.rule?.id).not.toBe(res.ruleId);
    // The requester can't decide it.
    expectError(await rpc("admin.approvals.decide", { id: res.approvalId, decision: "approve", note: "" }, admin.token), "FORBIDDEN");
    // The inbox shows it to another admin with what will happen.
    const inbox = await ok<{ items: ApprovalRow[] }>("admin.approvals.list", {}, admin2.token);
    const item = inbox.items.find((i) => i.id === res.approvalId)!;
    expect(item.kind).toBe("commission_change");
    expect(item.summary).toMatch(/12%/);
    expect(item.canDecide).toBe(true);
  });

  it("approved by another admin it prices new orders; an earlier order keeps its commission", async () => {
    const c = await newCustomer();
    const v = books.variants[0]!;
    const before = await place(c, [{ variantId: v.id, qty: 1 }], "online");
    const [b] = await q<{ commission_paise: string }>(`select commission_paise from seller_orders where id = $1`, [before.sellerOrderIds[0]]);

    const [req] = await q<{ id: string }>(
      `select id from approval_requests where kind = 'commission_change' and status = 'pending' and payload->>'ruleId' = $1`,
      [firstRuleId],
    );
    const decided = await ok<ApprovalRow>("admin.approvals.decide", { id: req!.id, decision: "approve", note: "OK" }, admin2.token);
    expect(decided.status).toBe("executed");
    const current = await rulesFor(admin.token, "current");
    expect(current.items.find((r) => r.id === firstRuleId)?.live).toBe(true);

    const after = await place(c, [{ variantId: v.id, qty: 1 }], "online");
    const [a] = await q<{ commission_paise: string; subtotal_paise: string }>(
      `select commission_paise, subtotal_paise from seller_orders where id = $1`,
      [after.sellerOrderIds[0]],
    );
    expect(Number(a!.commission_paise)).toBe(Math.round((Number(a!.subtotal_paise) * 1200) / 10_000));
    // The earlier order is untouched.
    const [b2] = await q<{ commission_paise: string }>(`select commission_paise from seller_orders where id = $1`, [before.sellerOrderIds[0]]);
    expect(b2!.commission_paise).toBe(b!.commission_paise);
    // Audited: the request, the approval and the activation.
    const logs = await q<{ action: string }>(
      `select action from audit_logs where entity_id in ($1, $2) order by seq`,
      [firstRuleId, req!.id],
    );
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(["commission.propose", "approval.request", "commission.activate", "approval.approve"]));
  });

  it("a replacement ends the old rule exactly when the new one starts", async () => {
    const res = await ok<{ ruleId: string; approvalId: string }>(
      "admin.commission.propose",
      { rule: { scope: "seller", sellerId: books.sellerId, percentBps: 900 }, replacesId: firstRuleId, reason: "Lower rate from today" },
      admin.token,
    );
    // While it waits, another change to the same rule is refused.
    const again = await rpc(
      "admin.commission.propose",
      { rule: { scope: "seller", sellerId: books.sellerId, percentBps: 800 }, replacesId: firstRuleId, reason: "Another try" },
      admin2.token,
    );
    expectError(again, "CONFLICT");
    // Finance may approve (approvals.decide).
    await ok("admin.approvals.decide", { id: res.approvalId, decision: "approve", note: "" }, finance.token);
    const [oldRule] = await q<{ valid_to: Date }>(`select valid_to from commission_rules where id = $1`, [firstRuleId]);
    const [newRule] = await q<{ valid_from: Date; status: string }>(`select valid_from, status from commission_rules where id = $1`, [res.ruleId]);
    expect(newRule!.status).toBe("active");
    expect(new Date(oldRule!.valid_to).getTime()).toBe(new Date(newRule!.valid_from).getTime());
    firstRuleId = res.ruleId;
  });

  it("a rejected change leaves everything as it was", async () => {
    const res = await ok<{ ruleId: string; approvalId: string }>(
      "admin.commission.propose",
      { rule: { scope: "seller", sellerId: books.sellerId, percentBps: 3000 }, replacesId: firstRuleId, reason: "Much higher" },
      admin.token,
    );
    await ok("admin.approvals.decide", { id: res.approvalId, decision: "reject", note: "Too high for this shop" }, owner);
    const [r] = await q<{ status: string }>(`select status from commission_rules where id = $1`, [res.ruleId]);
    expect(r!.status).toBe("pending_approval");
    const calc = await ok<CommissionCalcResult>(
      "admin.commission.calculate",
      { saleValuePaise: 100_000, categoryPath: bookPath, sellerId: books.sellerId },
      admin.token,
    );
    expect(calc.rule?.percentBps).toBe(900);
  });

  it("the requester can withdraw a pending change; nobody else can", async () => {
    const res = await ok<{ ruleId: string; approvalId: string }>(
      "admin.commission.propose",
      { rule: { scope: "seller_category", sellerId: books.sellerId, categoryPath: bookPath, percentBps: 400 }, reason: "Category deal" },
      admin.token,
    );
    expectError(await rpc("admin.commission.withdraw", { approvalId: res.approvalId }, admin2.token), "FORBIDDEN");
    await ok("admin.commission.withdraw", { approvalId: res.approvalId }, admin.token);
    const [r] = await q<{ status: string }>(`select status from commission_rules where id = $1`, [res.ruleId]);
    expect(r!.status).toBe("retired");
    const [a] = await q<{ status: string }>(`select status from approval_requests where id = $1`, [res.approvalId]);
    expect(a!.status).toBe("cancelled");
  });
});

describe("overlapping rules are refused", () => {
  it("a second active rule for the same shop and dates is refused when proposed", async () => {
    const r = await rpc(
      "admin.commission.propose",
      { rule: { scope: "seller", sellerId: books.sellerId, percentBps: 500 }, reason: "Duplicate" },
      admin.token,
    );
    expectError(r, "CONFLICT");
    expect(r.message).toMatch(/overlaps/);
  });

  it("and by the database itself, whatever writes it", async () => {
    await expect(
      q(
        `insert into commission_rules (scope, seller_id, percent_bps, valid_from, status) values ('seller', $1, 100, now() + interval '1 day', 'active')`,
        [books.sellerId],
      ),
    ).rejects.toThrow(/commission_rules_no_overlap/);
    // Pending rules may overlap (they aren't used for pricing).
    await q(
      `insert into commission_rules (scope, seller_id, percent_bps, valid_from, status) values ('seller', $1, 100, now() + interval '1 day', 'pending_approval')`,
      [books.sellerId],
    );
  });

  it("two people approving overlapping requests: the second approval is refused and stays pending", async () => {
    const from = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const to = new Date(Date.now() + 4 * 86_400_000).toISOString();
    const promo = (bps: number) => ({
      rule: { scope: "promotion", sellerId: books.sellerId, percentBps: bps, validFrom: from, validTo: to, note: "Book fair" },
      reason: "Book fair week",
    });
    const a = await ok<{ approvalId: string }>("admin.commission.propose", promo(200), admin.token);
    const b = await ok<{ approvalId: string }>("admin.commission.propose", promo(300), admin2.token);
    await ok("admin.approvals.decide", { id: a.approvalId, decision: "approve", note: "" }, admin2.token);
    const second = await rpc("admin.approvals.decide", { id: b.approvalId, decision: "approve", note: "" }, admin.token);
    expectError(second, "CONFLICT");
    const [s] = await q<{ status: string }>(`select status from approval_requests where id = $1`, [b.approvalId]);
    expect(s!.status).toBe("pending");
  });
});

describe("the calculator uses the same math as checkout", () => {
  it("equals what checkout stored on a real order", async () => {
    const c = await newCustomer();
    const v = books.variants[0]!;
    const placed = await place(c, [{ variantId: v.id, qty: 2 }], "online");
    const [so] = await q<{
      subtotal_paise: string;
      discount_paise: string;
      commission_paise: string;
      gst_on_commission_paise: string;
      tcs_paise: string;
      tds_paise: string;
      payable_paise: string;
    }>(`select * from seller_orders where id = $1`, [placed.sellerOrderIds[0]]);
    const sale = Number(so!.subtotal_paise) - Number(so!.discount_paise);
    const calc = await ok<CommissionCalcResult>(
      "admin.commission.calculate",
      { saleValuePaise: sale, categoryPath: bookPath, sellerId: books.sellerId },
      finance.token,
    );
    expect({
      commission: calc.commissionPaise,
      gst: calc.gstOnCommissionPaise,
      tcs: calc.tcsPaise,
      tds: calc.tdsPaise,
      payable: calc.sellerGetsPaise,
    }).toEqual({
      commission: Number(so!.commission_paise),
      gst: Number(so!.gst_on_commission_paise),
      tcs: Number(so!.tcs_paise),
      tds: Number(so!.tds_paise),
      payable: Number(so!.payable_paise),
    });
    expect(calc.seller?.name).toBeTruthy();
    expect(calc.rule?.label).toMatch(/Shop/);
  });

  it("a scheduled promotion shows in the calculator for its dates only", async () => {
    const inside = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const outside = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const at = (when: string) =>
      ok<CommissionCalcResult>("admin.commission.calculate", { saleValuePaise: 100_000, categoryPath: bookPath, sellerId: books.sellerId, at: when }, admin.token);
    expect((await at(inside)).rule?.scope).toBe("promotion");
    expect((await at(inside)).commissionPaise).toBe(2_000);
    expect((await at(outside)).rule?.scope).toBe("seller");
  });

  it("the own store pays no commission", async () => {
    const [own] = await q<{ id: string }>(`select id from sellers where is_platform_owned limit 1`);
    if (!own) return;
    const calc = await ok<CommissionCalcResult>(
      "admin.commission.calculate",
      { saleValuePaise: 100_000, categoryPath: bookPath, sellerId: own.id },
      admin.token,
    );
    expect(calc.ownStore).toBe(true);
    expect(calc.commissionPaise).toBe(0);
    expect(calc.sellerGetsPaise).toBe(100_000);
  });

  it("property: commission + GST + TCS + TDS + what the seller gets = the sale (when not capped at zero)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 100, max: 50_000_000 }),
        fc.integer({ min: 0, max: 5000 }),
        fc.integer({ min: 0, max: 50_000 }),
        fc.constantFrom(0, 500, 1200, 1800, 2800),
        fc.boolean(),
        fc.boolean(),
        (sale, bps, fixed, gst, gstRegistered, hasPan) => {
          const rule: CommissionRule = { id: "r", scope: "platform", percentBps: bps, fixedPaise: fixed, priority: 0, validFrom: new Date(0) };
          const commission = commissionFor(rule, sale);
          const p = sellerPayable({ lines: [{ saleValue: sale, gstRateBps: gst, commission }], seller: { gstRegistered, hasPan, tdsExempt: false } });
          expect(commission).toBeLessThanOrEqual(sale);
          if (p.payable > 0) expect(p.commission + p.gstOnCommission + p.tcs + p.tds + p.payable).toBe(sale);
          else expect(p.commission + p.gstOnCommission + p.tcs + p.tds).toBeGreaterThanOrEqual(sale);
        },
      ),
    );
  });
});

describe("ending a rule", () => {
  it("the platform default can't simply end; a shop rule ends after approval", async () => {
    const [platform] = await q<{ id: string }>(
      `select id from commission_rules where scope = 'platform' and status = 'active' and valid_to is null limit 1`,
    );
    expectError(await rpc("admin.commission.end", { id: platform!.id, reason: "Trying" }, admin.token), "BAD_REQUEST");
    const current = await rulesFor(admin.token, "current");
    const shopRule = current.items.find((r) => r.scope === "seller" && r.sellerId === books.sellerId)!;
    const res = await ok<{ approvalId: string }>("admin.commission.end", { id: shopRule.id, reason: "Contract ended" }, admin.token);
    await ok("admin.approvals.decide", { id: res.approvalId, decision: "approve", note: "" }, owner);
    const [r] = await q<{ valid_to: Date | null }>(`select valid_to from commission_rules where id = $1`, [shopRule.id]);
    expect(r!.valid_to).not.toBeNull();
    expect(new Date(r!.valid_to!).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });
});

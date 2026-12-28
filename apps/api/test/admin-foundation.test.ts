import { createHash, createHmac } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { AdminGlobalSearch, AdminMe, ApprovalRow, AuditChainCheck, AuditRow, ExportRow } from "@toumun/contracts";
import { app } from "../src/app";
import { db, type Db } from "../src/db";
import {
  approvalHash,
  canonicalJson,
  decideApproval,
  registerApprovalKind,
  requestApproval,
  unregisterApprovalKind,
} from "../src/lib/approvals";
import { buildQueuedExports, renderCsv, renderXlsx } from "../src/lib/exports";
import { maskPii } from "../src/lib/pii";
import { audit, type AdminActor } from "../src/modules/admin/audit";
import { verifyAuditChain } from "../src/modules/admin/core";
import { expectError, newCustomer, newPhone, ok, ORIGIN, place, q, rpc, shop, signIn } from "./helpers";

const OWNER_PHONE = "+919800000300";

/** A fresh staff member with exactly these roles. */
async function staff(role: string): Promise<{ token: string; id: string; actor: AdminActor }> {
  const phone = newPhone();
  const token = await signIn(phone);
  const [u] = await q<{ id: string }>(`update users set role = $1, name = $2 where phone_number = $3 returning id`, [role, `Test ${role}`, phone]);
  return { token, id: u!.id, actor: { user: { id: u!.id }, adminRole: role, ip: "127.0.0.1", requestId: "test" } };
}

let owner: string;
let support: Awaited<ReturnType<typeof staff>>;
let finance: Awaited<ReturnType<typeof staff>>;
let catalog: Awaited<ReturnType<typeof staff>>;
let admin: Awaited<ReturnType<typeof staff>>;

beforeAll(async () => {
  owner = await signIn(OWNER_PHONE);
  [support, finance, catalog, admin] = [await staff("support"), await staff("finance"), await staff("catalog"), await staff("admin")];
});

describe("requireStaff: each role gets exactly what the matrix says (phase2plan.md 3)", () => {
  // One representative procedure per area, with the roles allowed to call it.
  const CASES: [string, unknown, ("support" | "finance" | "catalog" | "admin")[]][] = [
    ["admin.orders", {}, ["support", "finance", "admin"]],
    ["admin.customers", {}, ["support", "finance", "admin"]],
    ["admin.sellers", {}, ["support", "finance", "catalog", "admin"]],
    ["admin.products", {}, ["catalog", "admin"]],
    ["catalogAdmin.brands", {}, ["catalog", "admin"]],
    ["admin.promotions", {}, ["catalog", "admin"]],
    ["admin.supportTickets", {}, ["support", "admin"]],
    ["admin.refunds", {}, ["support", "finance", "admin"]],
    ["admin.deliveryFeeRules", {}, ["admin"]],
    ["admin.onTimeReport", {}, ["finance", "catalog", "admin"]],
    ["admin.signInStats", {}, ["admin"]],
    ["admin.settings", {}, ["admin"]],
    ["admin.audit.list", {}, ["admin"]],
    ["admin.me", {}, ["support", "finance", "catalog", "admin"]],
    ["admin.exports.list", {}, ["support", "finance", "admin"]],
  ];
  it.each(CASES)("%s", async (path, input, allowed) => {
    for (const [name, who] of Object.entries({ support, finance, catalog, admin })) {
      const r = await rpc(path, input, who.token);
      if (allowed.includes(name as never)) expect(r.status, `${name} → ${path}: ${r.message}`).toBe(200);
      else expect({ who: name, status: r.status, code: r.code }).toEqual({ who: name, status: 403, code: "FORBIDDEN" });
    }
  });

  it("settings changes are the owner's alone: an admin without superadmin can't change COD rules", async () => {
    const input = { enabled: true, maxOrderPaise: 300000, feePaise: 1000, newAccountDays: 30, maxOpenCodOrdersForNewAccounts: 1, blockAfterRefusals: 2 };
    expectError(await rpc("admin.updateCod", input, admin.token), "FORBIDDEN");
    expect((await rpc("admin.updateCod", input, owner)).status).toBe(200);
  });

  it("a blocked staff member is refused, and the message is plain", async () => {
    const s = await staff("support");
    await q(`update users set banned = true where id = $1`, [s.id]);
    const r = await rpc("admin.me", {}, s.token);
    expectError(r, "FORBIDDEN");
    expect(r.message).toBe("Only NEIKart staff can open this.");
  });

  it("a customer is not staff", async () => {
    const c = await newCustomer();
    expectError(await rpc("admin.me", {}, c.token), "FORBIDDEN");
  });

  it("the idle limit applies to every staff role", async () => {
    const s = await staff("catalog");
    await q(`update sessions set updated_at = now() - interval '16 minutes' where user_id = $1`, [s.id]);
    expectError(await rpc("admin.me", {}, s.token), "UNAUTHORIZED");
  });

  it("support can approve a waiting refund up to ₹2,000 but not above it", async () => {
    const s = await shop(103);
    const v = s.variants.find((x) => x.available >= 3)!;
    const c = await newCustomer();
    const o = await place(c, [{ variantId: v.id, qty: 1 }], "online");
    await ok("checkout.simulatePayment", { orderId: o.orderId, outcome: "success" }, c.token);
    const so = o.sellerOrderIds[0]!;
    await ok("seller.orderAction", { id: so, action: "accept" }, s.token);
    await ok("seller.orderAction", { id: so, action: "pack" }, s.token);
    await ok("orders.requestCancel", { sellerOrderId: so, reason: "Ordered by mistake" }, c.token);
    await ok("seller.cancelRequestDecision", { id: so, decision: "approve" }, s.token);
    const [rf] = await q<{ id: string; amount_paise: string; status: string }>(`select id, amount_paise, status from refunds where seller_order_id = $1`, [so]);
    expect(rf!.status).toBe("awaiting_approval");
    // Make it look like a ₹2,500 refund: support is stopped.
    await q(`update refunds set amount_paise = 250000 where id = $1`, [rf!.id]);
    const r = await rpc("admin.refundDecision", { id: rf!.id, decision: "approve" }, support.token);
    expectError(r, "FORBIDDEN");
    expect(r.message).toBe("Refunds above ₹2,000 need finance or an admin to approve. Ask one of them.");
    // Back to the real amount (under the limit): support may approve it.
    await q(`update refunds set amount_paise = $2 where id = $1`, [rf!.id, rf!.amount_paise]);
    expect(Number(rf!.amount_paise)).toBeLessThanOrEqual(200_000);
    expect((await rpc("admin.refundDecision", { id: rf!.id, decision: "approve" }, support.token)).status).toBe(200);
  });
});

describe("admin.me and global search", () => {
  it("me lists roles and permissions; phone-only accounts have no email", async () => {
    const me = await ok<AdminMe>("admin.me", {}, catalog.token);
    expect(me.userId).toBe(catalog.id);
    expect(me.roles).toEqual(["catalog"]);
    expect(me.permissions.sort()).toEqual(["catalog.manage", "inventory.manage", "marketing.manage", "reports.view", "sellers.view"]);
    expect(me.email).toBeNull();
    const o = await ok<AdminMe>("admin.me", {}, owner);
    expect(o.permissions).toContain("staff.manage");
  });

  it("returns grouped results, hides what the role can't see, and never shows a full phone", async () => {
    const c = await newCustomer();
    const name = `Searchable ${c.phone.slice(-6)}`;
    await q(`update users set name = $1 where id = $2`, [name, c.userId]);
    const res = await ok<AdminGlobalSearch>("admin.globalSearch", { q: name }, support.token);
    const hit = res.customers.find((x) => x.id === c.userId);
    expect(hit?.phoneMasked).toBe(`••••••${c.phone.slice(-4)}`);
    expect(JSON.stringify(res)).not.toContain(c.phone.slice(-10));

    // By the last digits of the phone too.
    const byPhone = await ok<AdminGlobalSearch>("admin.globalSearch", { q: c.phone.slice(-8) }, support.token);
    expect(byPhone.customers.some((x) => x.id === c.userId)).toBe(true);

    const cat = await ok<AdminGlobalSearch>("admin.globalSearch", { q: "rice" }, catalog.token);
    expect(cat.customers).toEqual([]);
    expect(cat.orders).toEqual([]);
    expect(cat.products.length).toBeGreaterThan(0);
    expect(cat.products.length).toBeLessThanOrEqual(5);
  });
});

describe("admin.reveal", () => {
  it("shows the value, logs who looked without the value, and is refused without pii.reveal", async () => {
    const c = await newCustomer();
    const r = await ok<{ value: string }>("admin.reveal", { entityType: "customer", entityId: c.userId, field: "phone" }, support.token);
    expect(r.value).toBe(c.phone);
    const [log] = await q<{ action: string; actor_id: string; after: unknown; before: unknown }>(
      `select action, actor_id, after, before from audit_logs where entity_type = 'customer' and entity_id = $1 and action = 'pii.reveal' order by seq desc limit 1`,
      [c.userId],
    );
    expect(log).toMatchObject({ action: "pii.reveal", actor_id: support.id, after: { field: "phone" }, before: null });
    expect(JSON.stringify(log)).not.toContain(c.phone.slice(-6));

    const addr = await ok<{ value: string }>("admin.reveal", { entityType: "address", entityId: c.addressId, field: "address" }, support.token);
    expect(addr.value).toContain("House 1, Test Lane");
    expectError(await rpc("admin.reveal", { entityType: "customer", entityId: c.userId, field: "phone" }, catalog.token), "FORBIDDEN");
    expectError(await rpc("admin.reveal", { entityType: "customer", entityId: c.userId, field: "bank" }, support.token), "BAD_REQUEST");
    expectError(await rpc("admin.reveal", { entityType: "customer", entityId: c.userId, field: "email" }, support.token), "NOT_FOUND");
  });
});

describe("saved views and notes", () => {
  it("each staff member has their own views; saving by the same name replaces it", async () => {
    const v = await ok<{ id: string; name: string; query: string }>("admin.savedViews.save", { page: "orders", name: "COD", query: "?payment=cod" }, support.token);
    expect(v.query).toBe("payment=cod");
    const again = await ok<{ id: string; query: string }>("admin.savedViews.save", { page: "orders", name: "COD", query: "payment=cod&status=confirmed" }, support.token);
    expect(again.id).toBe(v.id);
    expect(await ok("admin.savedViews.list", { page: "orders" }, support.token)).toEqual([{ id: v.id, name: "COD", query: "payment=cod&status=confirmed" }]);
    expect(await ok("admin.savedViews.list", { page: "orders" }, finance.token)).toEqual([]);
    expectError(await rpc("admin.savedViews.remove", { id: v.id }, finance.token), "NOT_FOUND");
    await ok("admin.savedViews.remove", { id: v.id }, support.token);
    expect(await ok("admin.savedViews.list", { page: "orders" }, support.token)).toEqual([]);
  });

  it("notes are kept per object, audited without their text, and follow the object's permission", async () => {
    const id = "018f4e2a-7c1b-7000-8000-00000000abcd";
    const n = await ok<{ id: string; body: string; authorName: string }>("admin.notes.add", { entityType: "order", entityId: id, body: "Customer asked to deliver after 5 pm" }, support.token);
    expect(n.authorName).toBe("Test support");
    const list = await ok<{ id: string }[]>("admin.notes.list", { entityType: "order", entityId: id }, finance.token);
    expect(list.map((x) => x.id)).toEqual([n.id]);
    expectError(await rpc("admin.notes.list", { entityType: "order", entityId: id }, catalog.token), "FORBIDDEN");
    const [log] = await q<{ after: unknown }>(`select after from audit_logs where action = 'note.add' and entity_id = $1`, [id]);
    expect(log!.after).toEqual({ noteId: n.id });
  });
});

describe("two-person approvals", () => {
  const runs: unknown[] = [];
  beforeAll(() => {
    registerApprovalKind("test_payout", {
      label: "Test payout",
      permission: "money.manage",
      schema: z.object({ sellerId: z.string(), amountPaise: z.number().int().positive() }).strict(),
      execute: async (_tx, payload) => {
        runs.push(payload);
        return { paid: payload.amountPaise };
      },
    });
  });
  afterAll(() => unregisterApprovalKind("test_payout"));

  const request = (who: AdminActor, amountPaise = 500_000) =>
    db.transaction((tx) =>
      requestApproval(tx, { kind: "test_payout", payload: { sellerId: "s1", amountPaise }, amountPaise, reason: "Weekly payout", requestedBy: who, summary: "Pay Lalmuanpuii's Store" }),
    );

  it("the requester can never approve their own request", async () => {
    const { id } = await request(finance.actor);
    const r = await rpc("admin.approvals.decide", { id, decision: "approve", note: "" }, finance.token);
    expectError(r, "FORBIDDEN");
    expect(r.message).toContain("someone else");
    const mine = await ok<{ items: ApprovalRow[] }>("admin.approvals.list", {}, finance.token);
    expect(mine.items.find((x) => x.id === id)).toMatchObject({ mine: true, canDecide: false });
  });

  it("needs approvals.decide or the kind's permission", async () => {
    const { id } = await request(finance.actor);
    expectError(await rpc("admin.approvals.decide", { id, decision: "approve", note: "" }, catalog.token), "FORBIDDEN");
    const list = await ok<{ items: ApprovalRow[] }>("admin.approvals.list", {}, catalog.token);
    expect(list.items.some((x) => x.id === id)).toBe(false);
  });

  it("an expired request can't be approved and reads as expired", async () => {
    const { id } = await request(finance.actor);
    await q(`update approval_requests set expires_at = now() - interval '1 minute' where id = $1`, [id]);
    const r = await rpc("admin.approvals.decide", { id, decision: "approve", note: "" }, owner);
    expectError(r, "CONFLICT");
    expect(r.message).toContain("expired");
    expect((await q<{ status: string }>(`select status from approval_requests where id = $1`, [id]))[0]!.status).toBe("expired");
  });

  it("a payload changed after the request is refused", async () => {
    const { id } = await request(finance.actor);
    await q(`update approval_requests set payload = jsonb_set(payload, '{amountPaise}', '9999999') where id = $1`, [id]);
    const r = await rpc("admin.approvals.decide", { id, decision: "approve", note: "" }, owner);
    expectError(r, "CONFLICT");
    expect(r.message).toContain("changed");
    expect((await q<{ status: string }>(`select status from approval_requests where id = $1`, [id]))[0]!.status).toBe("pending");
  });

  it("approving runs the action exactly once, even when two people press Approve together", async () => {
    runs.length = 0;
    const { id } = await request(finance.actor, 700_000);
    const [a, b] = await Promise.all([
      rpc<ApprovalRow>("admin.approvals.decide", { id, decision: "approve", note: "Checked the statement" }, owner),
      rpc<ApprovalRow>("admin.approvals.decide", { id, decision: "approve", note: "" }, admin.token),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(runs).toEqual([{ sellerId: "s1", amountPaise: 700_000 }]);
    const row = (a.status === 200 ? a : b).body;
    expect(row).toMatchObject({ status: "executed", kindLabel: "Test payout", amountPaise: 700_000, mine: false, canDecide: false });
    const [stored] = await q<{ result: unknown; decided_by: string }>(`select result, decided_by from approval_requests where id = $1`, [id]);
    expect(stored!.result).toEqual({ paid: 700_000 });
    const logs = await q<{ action: string }>(`select action from audit_logs where entity_type = 'approval' and entity_id = $1 order by seq`, [id]);
    expect(logs.map((l) => l.action)).toEqual(["approval.request", "approval.approve"]);
  });

  it("rejecting needs a reason and runs nothing", async () => {
    runs.length = 0;
    const { id } = await request(finance.actor);
    expectError(await rpc("admin.approvals.decide", { id, decision: "reject", note: "" }, owner), "BAD_REQUEST");
    const row = await ok<ApprovalRow>("admin.approvals.decide", { id, decision: "reject", note: "Wrong seller" }, owner);
    expect(row).toMatchObject({ status: "rejected", decisionNote: "Wrong seller" });
    expect(runs).toEqual([]);
  });

  it("the database refuses the same person on both sides even without the API", async () => {
    const { id } = await request(finance.actor);
    await expect(q(`update approval_requests set decided_by = requested_by where id = $1`, [id])).rejects.toThrow(/two_people/);
  });

  it("hashes the same payload the same way whatever the key order", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } })).toBe('{"a":{"c":null,"d":[1,{"x":1,"y":2}]},"b":1}');
    const base = { kind: "k", requestedBy: "u", amountPaise: 1, payload: { a: 1, b: 2 } };
    expect(approvalHash(base)).toBe(approvalHash({ ...base, payload: { b: 2, a: 1 } }));
    expect(approvalHash(base)).not.toBe(approvalHash({ ...base, amountPaise: 2 }));
  });

  it("decideApproval refuses an unknown request", async () => {
    await expect(decideApproval(db, { id: "018f4e2a-7c1b-7000-8000-0000000000ff", decision: "approve", note: "", actor: admin.actor })).rejects.toThrow(/not found/);
  });
});

describe("audit log: masking and hash chain", () => {
  it("masks personal data in before/after", async () => {
    await audit(db, admin.actor, {
      action: "test.mask",
      entityType: "test",
      entityId: "mask-1",
      before: { phone: "+919812345678", email: "ruth@example.com", name: "Ruth", address: { line1: "House 12, Lane 3", pincode: "795006" }, panLast4: "1234" },
      after: { bank: { accountNumber: "123456789012", ifsc: "SBIN0001234" }, status: "active" },
    });
    const [row] = await q<{ before: Record<string, unknown>; after: Record<string, unknown> }>(`select before, after from audit_logs where entity_id = 'mask-1'`);
    expect(row!.before).toEqual({
      phone: "••••••5678",
      email: "r•••@example.com",
      name: "Ruth",
      address: { line1: "••••ne 3", pincode: "••••" },
      panLast4: "1234",
    });
    expect(row!.after).toEqual({ bank: { accountNumber: "••••9012", ifsc: "••••1234" }, status: "active" });
    expect(maskPii({ templateCode: "order.placed", count: 3 })).toEqual({ templateCode: "order.placed", count: 3 });
  });

  it("every insert joins the chain, even many at once, and the chain verifies", async () => {
    await Promise.all(
      Array.from({ length: 25 }, (_, i) => audit(db, admin.actor, { action: "test.parallel", entityType: "test", entityId: `p-${i}` })),
    );
    const res = await ok<AuditChainCheck>("admin.audit.verifyChain", {}, admin.token);
    expect(res).toMatchObject({ ok: true, brokenAt: null, problem: null });
    expect(res.checked).toBeGreaterThan(25);
    const seqs = await q<{ seq: string }>(`select seq from audit_logs order by seq`);
    expect(seqs.map((s) => Number(s.seq))).toEqual(seqs.map((_, i) => i + 1));
  });

  it("callers can't choose the chain fields", async () => {
    const [row] = await q<{ seq: string; hash: string }>(
      `insert into audit_logs (actor_role, action, entity_type, seq, prev_hash, hash) values ('system', 'test.forge', 'test', 1, 'x', 'y') returning seq, hash`,
    );
    expect(Number(row!.seq)).toBeGreaterThan(1);
    expect(row!.hash).not.toBe("y");
  });

  it("finds a changed row (someone with database access switching the guard off)", async () => {
    const client = await db.$client.connect();
    try {
      await client.query("begin");
      await client.query("alter table audit_logs disable trigger audit_logs_append_only");
      const [{ seq }] = (await client.query<{ seq: string }>(`update audit_logs set reason = 'edited' where seq = (select max(seq) - 3 from audit_logs) returning seq`)).rows as [{ seq: string }];
      const asDb = { execute: (query: unknown) => client.query(db.dialect.sqlToQuery(query as never).sql, db.dialect.sqlToQuery(query as never).params) } as unknown as Db;
      const res = await verifyAuditChain(asDb);
      expect(res).toMatchObject({ ok: false, brokenAt: Number(seq) });
      expect(res.problem).toContain("changed");
      await client.query(`delete from audit_logs where seq = (select max(seq) from audit_logs)`);
      const res2 = await verifyAuditChain(asDb);
      expect(res2.ok).toBe(false);
    } finally {
      await client.query("rollback");
      client.release();
    }
    expect((await verifyAuditChain(db)).ok).toBe(true);
  });

  it("lists with filters and cursor, newest first, masked", async () => {
    for (let i = 0; i < 55; i++) await audit(db, admin.actor, { action: "test.page", entityType: "test", entityId: `page-${i}` });
    const first = await ok<{ items: AuditRow[]; nextCursor: string | null }>("admin.audit.list", { action: "test" }, admin.token);
    expect(first.items.length).toBe(50);
    expect(first.items.every((x) => x.action.startsWith("test."))).toBe(true);
    expect(first.nextCursor).not.toBeNull();
    const next = await ok<{ items: AuditRow[] }>("admin.audit.list", { action: "test", cursor: first.nextCursor! }, admin.token);
    expect(next.items[0]!.seq).toBeLessThan(first.items.at(-1)!.seq);
    const one = await ok<{ items: AuditRow[] }>("admin.audit.list", { entityType: "test", entityId: "mask-1" }, admin.token);
    expect(one.items).toHaveLength(1);
    expect((one.items[0]!.before as { phone: string }).phone).toBe("••••••5678");
    const today = new Date().toISOString().slice(0, 10);
    const dated = await ok<{ items: AuditRow[] }>("admin.audit.list", { from: today, to: today, actorId: admin.id }, admin.token);
    expect(dated.items.length).toBeGreaterThan(0);
    expect(dated.items.every((x) => x.actorId === admin.id)).toBe(true);
  });
});

describe("exports", () => {
  const fetchFile = (url: string, token: string) =>
    app.request(url, { headers: { origin: ORIGIN, authorization: `Bearer ${token}` } });

  async function made(format: "csv" | "xlsx" | "pdf", token: string) {
    const created = await ok<ExportRow>("admin.exports.create", { kind: "audit_log", format, params: { action: "test" } }, token);
    expect(created.status).toBe("queued");
    await buildQueuedExports(db, 20);
    const list = await ok<ExportRow[]>("admin.exports.list", {}, token);
    const row = list.find((x) => x.id === created.id)!;
    expect(row, JSON.stringify(row)).toMatchObject({ status: "ready", error: null });
    const link = await ok<{ url: string; fileName: string; expiresAt: string }>("admin.exports.download", { id: created.id }, token);
    return { row, link };
  }

  it("lists only the kinds the role may make", async () => {
    expect((await ok<{ kind: string }[]>("admin.exports.kinds", {}, admin.token)).map((k) => k.kind)).toContain("audit_log");
    expect((await ok<{ kind: string }[]>("admin.exports.kinds", {}, support.token)).map((k) => k.kind)).not.toContain("audit_log");
    expectError(await rpc("admin.exports.create", { kind: "audit_log", format: "csv", params: {} }, support.token), "FORBIDDEN");
    expectError(await rpc("admin.exports.create", { kind: "no_such_kind", format: "csv", params: {} }, admin.token), "NOT_FOUND");
    expectError(await rpc("admin.exports.create", { kind: "audit_log", format: "csv", params: { from: "yesterday" } }, admin.token), "BAD_REQUEST");
  });

  it("CSV: header, rows, no formulas; the link works for 15 minutes for the same person only", async () => {
    const { row, link } = await made("csv", admin.token);
    expect(link.fileName).toMatch(/^audit-log-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(new Date(link.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(15 * 60_000);
    const res = await fetchFile(link.url, admin.token);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM, so Excel reads UTF-8
    const text = bytes.subarray(3).toString("utf8");
    expect(text.startsWith("When,Entry,Staff member,Role,Action,Object,Object id,Reason,From address\r\n")).toBe(true);
    expect(text.split("\r\n").length).toBe((row.rowCount ?? 0) + 2);

    expect((await fetchFile(link.url, owner)).status).toBe(404);
    expect((await fetchFile(link.url.replace(/sig=[^&]+/, "sig=AAAA"), admin.token)).status).toBe(404);
    expect((await app.request(link.url)).status).toBe(401);
    const actions = await q<{ action: string }>(`select action from audit_logs where entity_type = 'export' and entity_id = $1 order by seq`, [row.id]);
    expect(actions.map((a) => a.action)).toEqual(["export.create", "export.link", "export.download"]);
  });

  it("an old link stops working", async () => {
    const { link } = await made("csv", admin.token);
    const url = new URL(link.url, "http://x");
    const id = url.pathname.split("/")[3]!;
    const exp = Math.floor(Date.now() / 1000) - 1;
    const key = createHash("sha256").update(`neikart-export-link:${process.env.BETTER_AUTH_SECRET}`).digest();
    const sig = createHmac("sha256", key).update(`${id}.${admin.id}.${exp}`).digest("base64url");
    expect((await fetchFile(`/admin/exports/${id}/file?exp=${exp}&sig=${sig}`, admin.token)).status).toBe(410);
  });

  it("Excel: a real .xlsx with number and date cells and a totals row", async () => {
    const { link } = await made("xlsx", admin.token);
    const res = await fetchFile(link.url, admin.token);
    expect(res.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const bytes = Buffer.from(await res.arrayBuffer());
    expect(bytes.subarray(0, 2).toString()).toBe("PK");
    const sheet = unzipEntry(bytes, "xl/worksheets/sheet1.xml");
    expect(sheet).toMatch(/<c r="A5" s="4"><v>\d+\.\d+<\/v><\/c>/); // a date-time cell, not text
    expect(sheet).toMatch(/<c r="B5" s="5"><v>\d+<\/v><\/c>/); // a whole number cell
    expect(unzipEntry(bytes, "[Content_Types].xml")).toContain("spreadsheetml.sheet.main+xml");

    // Money columns: rupees as numbers with a SUM() totals row (cached value included).
    const money = renderXlsx(
      { heading: ["Sales", "Period: Dec 2026"], title: "Sales" },
      [
        { header: "Shop", type: "text", value: (r: { shop: string }) => r.shop },
        { header: "Sales", type: "money", total: true, value: (r: { paise: number }) => r.paise },
        { header: "Orders", type: "integer", total: true, value: (r: { n: number }) => r.n },
      ] as never,
      [
        { shop: "=HYPERLINK(1)", paise: 123_456, n: 3 },
        { shop: "Puan House", paise: 100_000, n: 2 },
      ],
    );
    const ms = unzipEntry(money, "xl/worksheets/sheet1.xml");
    expect(ms).toContain('<c r="B5" s="2"><v>1234.56</v></c>');
    expect(ms).toContain('<c r="A7" t="inlineStr" s="8"><is><t>Total</t></is></c>');
    expect(ms).toContain('<c r="B7" s="9"><f>SUM(B5:B6)</f><v>2234.56</v></c>');
    expect(ms).toContain('<c r="C7" s="10"><f>SUM(C5:C6)</f><v>5</v></c>');
    // Text that looks like a formula stays text.
    expect(ms).toContain('t="inlineStr" s="0"><is><t xml:space="preserve">=HYPERLINK(1)</t>');
    expect(renderCsv([{ header: "Shop", type: "text", value: (r: { s: string }) => r.s }] as never, [{ s: "=cmd()" }, { s: 'Say "hi", ok' }]).toString("utf8")).toBe(
      '\uFEFFShop\r\n\'=cmd()\r\n"Say ""hi"", ok"\r\n',
    );
  });

  it("PDF: carries the business name, the title and the export time", async () => {
    const { link } = await made("pdf", admin.token);
    const res = await fetchFile(link.url, admin.token);
    const bytes = Buffer.from(await res.arrayBuffer());
    const text = bytes.toString("latin1");
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("(Audit log)");
    expect(text).toMatch(/Exported \d{1,2} \w{3} \d{4}/);
    const [{ name }] = await q<{ name: string }>(`select value->>'legalName' as name from settings where key = 'platform'`) as [{ name: string }];
    expect(text).toContain(name.replace(/[()\\]/g, (m) => `\\${m}`));
  });

  it("someone else can't get a link to your file", async () => {
    const { row } = await made("csv", admin.token);
    expectError(await rpc("admin.exports.download", { id: row.id }, owner), "NOT_FOUND");
  });
});

describe("migration 0016 reference data", () => {
  it("seeds the homepage sections, the main stock location, couriers and the prohibited list", async () => {
    // Every seeded block is there. Their order is the homepage manager's (the approved layout is applied on first
    // use, phase2plan.md 4.10), so it isn't checked here.
    const sections = await q<{ key: string }>(`select key from home_sections order by position`);
    expect(sections.map((s) => s.key)).toEqual(expect.arrayContaining([
      "banners",
      "categories",
      "featured_products",
      "best_selling",
      "new_arrivals",
      "special_offers",
      "recommended",
      "trusted_sellers",
      "recently_viewed",
      "customer_support",
    ]));
    expect(await q(`select name from stock_locations where is_default`)).toEqual([{ name: "Main store" }]);
    expect((await q(`select 1 from couriers`)).length).toBeGreaterThanOrEqual(5);
    expect((await q(`select 1 from prohibited_keywords where scope = 'second_hand' and keyword = 'helmet'`)).length).toBe(1);
  });

  it("own-store stock is split by location and follows every change to inventory", async () => {
    const [v] = await q<{ variant_id: string; on_hand: number; location_id: string }>(`
      select i.variant_id, i.on_hand, i.location_id from inventory i join product_variants pv on pv.id = i.variant_id
      join products p on p.id = pv.product_id join stores st on st.id = p.store_id join sellers se on se.id = st.seller_id
      where se.is_platform_owned and i.on_hand > 2 limit 1`);
    expect(v?.location_id).toBeTruthy();
    const levels = async () => (await q<{ sum: number }>(`select coalesce(sum(on_hand), 0)::int as sum from stock_levels where variant_id = $1`, [v!.variant_id]))[0]!.sum;
    const onHand = async () => (await q<{ on_hand: number }>(`select on_hand from inventory where variant_id = $1`, [v!.variant_id]))[0]!.on_hand;
    expect(await levels()).toBe(await onHand());
    // Other files may already have spread this item over several places: remember each, to put back exactly.
    const startLevels = await q<{ location_id: string; on_hand: number }>(`select location_id, on_hand from stock_levels where variant_id = $1`, [v!.variant_id]);
    await q(`update inventory set on_hand = on_hand - 1 where variant_id = $1`, [v!.variant_id]);
    expect(await levels()).toBe(await onHand());
    // A second location: receiving there raises that location only; a sale takes from the packing location first.
    const [loc] = await q<{ id: string }>(`insert into stock_locations (name, code) values ('Godown test', 'GDT') returning id`);
    const client = await db.$client.connect();
    try {
      await client.query("begin");
      await client.query(`select set_config('toumun.stock_location', $1, true)`, [loc!.id]);
      await client.query(`update inventory set on_hand = on_hand + 5 where variant_id = $1`, [v!.variant_id]);
      await client.query("commit");
    } finally {
      client.release();
    }
    expect((await q<{ on_hand: number }>(`select on_hand from stock_levels where variant_id = $1 and location_id = $2`, [v!.variant_id, loc!.id]))[0]!.on_hand).toBe(5);
    expect(await levels()).toBe(await onHand());
    await q(`update inventory set on_hand = on_hand - 5 where variant_id = $1`, [v!.variant_id]);
    expect(await levels()).toBe(await onHand());
    // Put things back as they were for later test files.
    await q(`update inventory set on_hand = on_hand + 1 where variant_id = $1`, [v!.variant_id]);
    await q(`delete from stock_levels where location_id = $1`, [loc!.id]);
    for (const l of startLevels)
      await q(`update stock_levels set on_hand = $2 where variant_id = $1 and location_id = $3`, [v!.variant_id, l.on_hand, l.location_id]);
    await q(`delete from stock_locations where id = $1`, [loc!.id]);
    expect(await levels()).toBe(await onHand());
  });

  it("refuses overlapping active commission rules for the same scope", async () => {
    await expect(q(`insert into commission_rules (scope, percent_bps, note) values ('platform', 700, 'overlap')`)).rejects.toThrow(/commission_rules_no_overlap/);
    // A pending change may overlap until it is approved.
    const [r] = await q<{ id: string }>(`insert into commission_rules (scope, percent_bps, status, note) values ('platform', 700, 'pending_approval', 'proposal') returning id`);
    await q(`delete from commission_rules where id = $1`, [r!.id]);
  });

  it("keeps every published version of a policy page", async () => {
    const [p] = await q<{ id: string; version: number }>(`select id, version from cms_pages where slug = 'terms'`);
    expect((await q(`select 1 from cms_page_versions where page_id = $1 and version = $2`, [p!.id, p!.version])).length).toBe(1);
    await expect(q(`update cms_page_versions set body_md = 'x' where page_id = $1`, [p!.id])).rejects.toThrow(/append-only/);
  });
});

/** Reads one file out of a ZIP (enough for the tests: central directory + deflate). */
function unzipEntry(zipBytes: Buffer, name: string): string {
  const end = zipBytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zipBytes.readUInt16LE(end + 10);
  let p = zipBytes.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    const size = zipBytes.readUInt32LE(p + 20);
    const nameLen = zipBytes.readUInt16LE(p + 28);
    const extra = zipBytes.readUInt16LE(p + 30);
    const comment = zipBytes.readUInt16LE(p + 32);
    const offset = zipBytes.readUInt32LE(p + 42);
    const entry = zipBytes.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    if (entry === name) {
      const localNameLen = zipBytes.readUInt16LE(offset + 26);
      const localExtra = zipBytes.readUInt16LE(offset + 28);
      const start = offset + 30 + localNameLen + localExtra;
      return inflateRawSync(zipBytes.subarray(start, start + size)).toString("utf8");
    }
    p += 46 + nameLen + extra + comment;
  }
  throw new Error(`${name} not in zip`);
}

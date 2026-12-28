import { describe, expect, it } from "vitest";
import { db } from "../src/db";
import { anchorAuditChain, ANCHOR_EVERY_MS, checkAnchors, readAnchorObject, type AnchorRow } from "../src/lib/audit-anchor";
import { verifyAuditChain } from "../src/modules/admin/core";
import { q } from "./helpers";

// phase3plan.md section 4: the audit chain head goes to write-once storage every hour, and the chain check uses it.

const head = async () => (await q<{ seq: string; hash: string }>(`select seq, hash from audit_chain_head where id`))[0]!;
const lastAnchor = async () =>
  (await q<AnchorRow & { created_at: Date }>(
    `select a.seq, a.hash, a.object_key, l.hash as chain_hash, a.created_at from audit_anchors a left join audit_logs l on l.seq = a.seq order by a.seq desc limit 1`,
  ))[0];

async function addAuditRow() {
  await q(
    `insert into audit_logs (actor_id, actor_role, action, entity_type, entity_id, reason) values (null, 'system', 'test.anchor', 'test', null, 'anchor test')`,
  );
}

describe("audit chain anchors", () => {
  it("writes the head to safe storage at most hourly, only when the log grew, and the chain check reads it back", async () => {
    await addAuditRow();
    const far = new Date(Date.now() + 10 * ANCHOR_EVERY_MS);
    const first = await anchorAuditChain(db, far);
    const h = await head();
    expect(first?.seq ?? Number((await lastAnchor())!.seq)).toBe(Number(h.seq));
    // Within the hour, or with nothing new: nothing written.
    expect(await anchorAuditChain(db, new Date(far.getTime() + 60_000))).toBeNull();
    expect(await anchorAuditChain(db, new Date(far.getTime() + 2 * ANCHOR_EVERY_MS))).toBeNull();

    const a = (await lastAnchor())!;
    expect(a.hash).toBe(a.chain_hash);
    const copy = JSON.parse((await readAnchorObject(a.object_key!))!) as { seq: number; hash: string };
    expect(copy).toMatchObject({ seq: Number(a.seq), hash: a.hash });
    expect((await verifyAuditChain(db)).ok).toBe(true);
  });

  it("anchors can't be changed or removed", async () => {
    await expect(q(`update audit_anchors set hash = 'x'`)).rejects.toMatchObject({ code: "42501" });
    await expect(q(`delete from audit_anchors`)).rejects.toMatchObject({ code: "42501" });
  });

  it("notices a rewritten log, a missing entry and a missing or altered safe-storage copy", async () => {
    const good: AnchorRow = { seq: "7", hash: "abc", object_key: null, chain_hash: "abc" };
    expect((await checkAnchors([good], async () => null)).problem).toBeNull();
    expect((await checkAnchors([{ ...good, chain_hash: "zzz" }], async () => null)).problem).toContain("rewritten");
    expect((await checkAnchors([{ ...good, chain_hash: null }], async () => null)).problem).toContain("missing from the log");

    const a = (await lastAnchor())!;
    const real = (await readAnchorObject(a.object_key!))!;
    const rows = [{ seq: a.seq, hash: a.hash, object_key: a.object_key, chain_hash: a.chain_hash }];
    expect((await checkAnchors(rows, async () => real)).problem).toBeNull();
    expect((await checkAnchors(rows, async () => null)).problem).toContain("can't be read");
    const forged = JSON.stringify({ ...JSON.parse(real), hash: "f".repeat(64) });
    expect((await checkAnchors(rows, async () => forged)).problem).toContain("doesn't match");
    expect((await checkAnchors(rows, async () => "not json")).problem).toContain("doesn't match");
  });
});

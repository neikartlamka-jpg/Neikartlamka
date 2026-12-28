import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Db } from "../db";
import { env } from "../env";
import { getObject, putObject } from "./storage";

/**
 * Hourly anchor of the audit chain (phase3plan.md section 4, "the chain head is written every hour to a write-once
 * (object-lock) bucket in India"). The head (last seq and its hash) goes to S3_AUDIT_BUCKET, whose bucket lock
 * rule keeps every object for at least a year (infra/runbooks/audit-anchors.md), and into audit_anchors
 * (insert-only). Someone able to rewrite audit_logs and audit_chain_head together still can't change the anchors
 * already sent, so `verifyAnchors` catches it.
 *
 * Runs every minute from the worker; writes at most once an hour, and only when the log has grown since the last
 * anchor (the existing anchor still covers an unchanged head).
 */
export const ANCHOR_EVERY_MS = 60 * 60_000;

export interface AnchorFile {
  seq: number;
  hash: string | null;
  at: string;
  /** sha256 of "seq:hash:at", so a damaged file is noticed. */
  check: string;
}

const checkOf = (seq: number, hash: string | null, at: string) =>
  createHash("sha256").update(`${seq}:${hash ?? ""}:${at}`).digest("hex");

export async function anchorAuditChain(db: Db, now = new Date()): Promise<{ seq: number; key: string } | null> {
  const [last] = (
    await db.execute<{ seq: string; created_at: Date }>(sql`select seq, created_at from audit_anchors order by seq desc limit 1`)
  ).rows;
  const [head] = (await db.execute<{ seq: string; hash: string | null }>(sql`select seq, hash from audit_chain_head where id`)).rows;
  if (!head || Number(head.seq) === 0) return null;
  const seq = Number(head.seq);
  if (last && (Number(last.seq) === seq || now.getTime() - new Date(last.created_at).getTime() < ANCHOR_EVERY_MS)) return null;
  const at = now.toISOString();
  const file: AnchorFile = { seq, hash: head.hash, at, check: checkOf(seq, head.hash, at) };
  const key = `audit-anchors/${env.NODE_ENV}/${at.slice(0, 10)}/${String(seq).padStart(12, "0")}.json`;
  // The write-once copy first: if it fails, nothing is recorded and the next minute tries again.
  await putObject("audit", key, Buffer.from(JSON.stringify(file)), "application/json");
  await db.execute(sql`insert into audit_anchors (seq, hash, object_key) values (${seq}, ${head.hash ?? ""}, ${key}) on conflict (seq) do nothing`);
  return { seq, key };
}

export type AnchorRow = {
  seq: string;
  hash: string;
  object_key: string | null;
  chain_hash: string | null;
};

/** The checks behind `verifyAnchors`, on given rows (also used by the tests). */
export async function checkAnchors(
  rows: AnchorRow[],
  read: (key: string) => Promise<string | null>,
): Promise<{ checked: number; problem: string | null }> {
  for (const a of rows) {
    if (a.chain_hash === null) return { checked: rows.length, problem: `Entry ${a.seq}, anchored earlier, is missing from the log.` };
    if (a.chain_hash !== a.hash)
      return { checked: rows.length, problem: `Entry ${a.seq} no longer matches the copy sent to safe storage (the log was rewritten).` };
  }
  const newest = rows.at(-1);
  if (newest?.object_key) {
    const text = await read(newest.object_key).catch(() => null);
    if (text === null) return { checked: rows.length, problem: `The safe-storage copy for entry ${newest.seq} can't be read.` };
    let f: AnchorFile | null = null;
    try {
      f = JSON.parse(text) as AnchorFile;
    } catch {
      /* damaged */
    }
    if (!f || f.seq !== Number(newest.seq) || (f.hash ?? "") !== newest.hash || f.check !== checkOf(f.seq, f.hash, f.at))
      return { checked: rows.length, problem: `The safe-storage copy for entry ${newest.seq} doesn't match the database.` };
  }
  return { checked: rows.length, problem: null };
}

export const readAnchorObject = async (key: string): Promise<string | null> => {
  const obj = await getObject("audit", key);
  return obj ? new Response(obj.body).text() : null;
};

/**
 * Every anchor must still match the chain (the entry at that seq has that hash), and the newest anchor's
 * write-once copy must exist and agree. Returns a plain-language problem, or null.
 */
export async function verifyAnchors(db: Db): Promise<{ checked: number; problem: string | null }> {
  const r = await db.execute<AnchorRow>(sql`
    select a.seq, a.hash, a.object_key, l.hash as chain_hash
    from audit_anchors a left join audit_logs l on l.seq = a.seq order by a.seq`);
  return checkAnchors(r.rows, readAnchorObject);
}

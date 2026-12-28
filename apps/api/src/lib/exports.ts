/**
 * File exports for the admin panel (phase2plan.md 4.14, 5; docs/adr/016-admin-foundation.md).
 *
 * A module registers a kind once, at import time (the worker loads router.ts, so every module's kinds exist there):
 *
 *   registerExport("orders", {
 *     permission: "orders.view", title: "Orders", description: "Every order placed in the period.",
 *     params: z.object({ from: z.iso.date(), to: z.iso.date() }),
 *     columns: [{ header: "Order", type: "text", value: (r) => r.orderNo }, { header: "Total", type: "money", total: true, value: (r) => r.totalPaise }],
 *     rows: (db, p) => loadOrders(db, p),
 *   });
 *
 * admin.exports.create checks the permission and queues a row; the worker builds the CSV, Excel or PDF file, keeps it
 * in private storage (the KYC area, never public) for 7 days, and admin.exports.download hands out a link that works
 * for 15 minutes for the same staff member. Creating, linking and downloading are all in the audit log.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { ORPCError } from "@orpc/server";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { can, type AdminPermission } from "@toumun/auth";
import type { ExportFormat, ExportRow } from "@toumun/contracts";
import type { Db, Tx } from "../db";
import { env } from "../env";
import { audit, type AdminActor } from "../modules/admin/audit";
import { INK_2, PdfDocument, rs, type Column, type TableCell } from "./pdf";
import { deleteObject, putObject } from "./storage";
import { buildXlsx, type XlsxCellType, type XlsxValue } from "./xlsx";

type Exec = Db | Tx;

export interface ExportColumn<R> {
  header: string;
  /** money: return paise (whole number); date / datetime: a Date or ISO string; percent: a fraction (0.25). */
  type: XlsxCellType;
  value: (row: R) => XlsxValue;
  /** Add up in the totals row (Excel and PDF). */
  total?: boolean;
  /** Excel width in characters; the PDF uses it as a relative width. */
  width?: number;
}

export interface ExportKind<P = Record<string, unknown>, R = unknown> {
  /** Who may create (and download) it. */
  permission: AdminPermission;
  /** File and page title. May depend on the parameters ("Orders, December 2026"). */
  title: string | ((params: P) => string);
  /** One sentence in plain English saying what it shows (printed on the PDF, listed in admin.exports.kinds). */
  description: string;
  /** Validates admin.exports.create's params. Defaults to "no parameters". */
  params?: z.ZodType<P>;
  columns: ExportColumn<R>[];
  /** `who` is the person the file is for, as they are when it is built (a role taken away since no longer counts). */
  rows: (db: Db, params: P, who: ExportRequester) => Promise<R[]>;
  /** "1 Dec 2026 – 31 Dec 2026", shown under the title. */
  period?: (params: P) => string | null;
  /** Defaults to all three. */
  formats?: ExportFormat[];
  /** Holds personal data that `rows` shows in full for staff with pii.reveal: the audit entry then says so. */
  personalData?: boolean;
}

/** Who asked for a file. Kinds that hold personal data mask it unless `revealPii` (the pii.reveal permission). */
export interface ExportRequester {
  userId: string;
  role: string;
  revealPii: boolean;
}

const registry = new Map<string, ExportKind<never, never>>();

export function registerExport<P, R>(kind: string, def: ExportKind<P, R>): void {
  if (!/^[a-z][a-z0-9_]{1,59}$/.test(kind)) throw new Error(`Bad export kind name "${kind}"`);
  if (registry.has(kind)) throw new Error(`Export kind "${kind}" is registered twice`);
  registry.set(kind, def as unknown as ExportKind<never, never>);
}

export const exportKind = (kind: string) => registry.get(kind) as ExportKind<Record<string, unknown>, unknown> | undefined;

/** Kinds this staff member may create, for the "Download" menus. */
export function exportKindsFor(role: string) {
  return [...registry.entries()]
    .filter(([, d]) => can(role, d.permission))
    .map(([kind, d]) => ({
      kind,
      title: typeof d.title === "string" ? d.title : kind.replaceAll("_", " "),
      description: d.description,
      formats: d.formats ?? (["csv", "xlsx", "pdf"] as ExportFormat[]),
    }));
}

/** Rows above this can't be exported at all; PDFs stop earlier (they are for reading, not for data). */
export const MAX_EXPORT_ROWS = 200_000;
export const MAX_PDF_ROWS = 5_000;
/** How long a finished file is kept before it is deleted. */
export const EXPORT_KEEP_DAYS = 7;
/** How long a download link works. */
export const LINK_MINUTES = 15;

const MIME: Record<ExportFormat, string> = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};
export const exportMime = (f: ExportFormat) => MIME[f];

type DbRow = {
  id: string;
  kind: string;
  format: ExportFormat;
  params: Record<string, unknown>;
  status: ExportRow["status"];
  title: string;
  file_name: string | null;
  storage_key: string | null;
  bytes: number | null;
  row_count: number | null;
  error: string | null;
  requested_by: string;
  created_at: Date;
  finished_at: Date | null;
  expires_at: Date | null;
};

export const toExportRow = (r: DbRow): ExportRow => ({
  id: r.id,
  kind: r.kind,
  format: r.format,
  title: r.title,
  status: r.status,
  fileName: r.file_name,
  bytes: r.bytes,
  rowCount: r.row_count,
  error: r.error,
  createdAt: new Date(r.created_at).toISOString(),
  finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
  expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
});

function parseParams(def: ExportKind<Record<string, unknown>, unknown>, params: unknown): Record<string, unknown> {
  if (!def.params) return {};
  const r = def.params.safeParse(params ?? {});
  if (!r.success)
    throw new ORPCError("BAD_REQUEST", {
      message: `Check the export options: ${r.error.issues.map((i) => `${i.path.join(".") || "options"} ${i.message.toLowerCase()}`).join("; ")}.`,
    });
  return r.data;
}

const titleOf = (def: ExportKind<Record<string, unknown>, unknown>, params: Record<string, unknown>) =>
  typeof def.title === "string" ? def.title : def.title(params);

/** Queues an export after checking the kind, the permission, the format and the parameters. Audited. */
export async function createExport(
  db: Db,
  actor: AdminActor,
  input: { kind: string; format: ExportFormat; params: unknown },
): Promise<ExportRow> {
  const def = exportKind(input.kind);
  if (!def) throw new ORPCError("NOT_FOUND", { message: "That kind of download doesn't exist." });
  if (!can(actor.adminRole, def.permission))
    throw new ORPCError("FORBIDDEN", { message: "Your role can't download this. Ask the owner if you need it." });
  if (!(def.formats ?? ["csv", "xlsx", "pdf"]).includes(input.format))
    throw new ORPCError("BAD_REQUEST", { message: `This download isn't available as ${input.format.toUpperCase()}.` });
  const params = parseParams(def, input.params);
  // A few at a time per person, so one click can't fill the queue.
  const busy = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from exports where requested_by = ${actor.user.id} and status in ('queued', 'running')`);
  if ((busy.rows[0]?.n ?? 0) >= 5)
    throw new ORPCError("TOO_MANY_REQUESTS", { message: "You already have 5 downloads being made. Wait for them to finish." });
  const row = await db.transaction(async (tx) => {
    const r = await tx.execute<DbRow>(sql`
      insert into exports (kind, format, params, title, requested_by)
      values (${input.kind}, ${input.format}, ${JSON.stringify(params)}::jsonb, ${titleOf(def, params)}, ${actor.user.id})
      returning *`);
    const created = r.rows[0]!;
    await audit(tx, actor, {
      action: "export.create",
      entityType: "export",
      entityId: created.id,
      after: { kind: input.kind, format: input.format, params, ...(def.personalData && can(actor.adminRole, "pii.reveal") ? { personalDataShown: true } : {}) },
    });
    return created;
  });
  // Wakes the worker (it also sweeps every minute).
  await db.execute(sql`select pg_notify('exports_queued', ${row.id})`);
  return toExportRow(row);
}

// Building -----------------------------------------------------------------------------------------------------

const IST = "Asia/Kolkata";
export const istDateTime = (d: Date) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }).format(d);
const istDate = (d: Date) => new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short", year: "numeric" }).format(d);

/** Plain-English failure shown to staff (the technical reason goes to the server log only). */
class ExportProblem extends Error {}

function toDate(v: XlsxValue): Date | null {
  if (v instanceof Date) return v;
  if (typeof v === "string" || typeof v === "number") {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** Money columns hold paise; files show rupees. */
const cellValue = (type: XlsxCellType, v: XlsxValue): XlsxValue =>
  type === "money" && typeof v === "number" ? Math.round(v) / 100 : type === "date" || type === "datetime" ? (toDate(v) ?? v) : v;

/** CSV text cell: quoted when needed; a leading = + - @ is defused so a spreadsheet never runs it as a formula. */
function csvCell(type: XlsxCellType, v: XlsxValue): string {
  if (v === null || v === undefined) return "";
  let s: string;
  if (type === "money" && typeof v === "number") s = (Math.round(v) / 100).toFixed(2);
  else if (type === "date") s = toDate(v)?.toLocaleDateString("en-CA", { timeZone: IST }) ?? String(v);
  else if (type === "datetime") {
    const d = toDate(v);
    s = d ? new Intl.DateTimeFormat("sv-SE", { timeZone: IST, dateStyle: "short", timeStyle: "short" }).format(d) : String(v);
  } else s = v instanceof Date ? v.toISOString() : String(v);
  if (type === "text" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export function renderCsv(columns: ExportColumn<unknown>[], rows: unknown[]): Buffer {
  const lines = [columns.map((c) => csvCell("text", c.header)).join(",")];
  for (const r of rows) lines.push(columns.map((c) => csvCell(c.type, c.value(r))).join(","));
  // BOM: Excel opens UTF-8 (₹, names in Mizo and Thadou) correctly.
  return Buffer.from(`\uFEFF${lines.join("\r\n")}\r\n`, "utf8");
}

export function renderXlsx(meta: { heading: string[]; title: string }, columns: ExportColumn<unknown>[], rows: unknown[]): Buffer {
  return buildXlsx({
    heading: meta.heading,
    sheetName: meta.title,
    columns: columns.map((c) => ({ header: c.header, type: c.type, width: c.width, total: c.total })),
    rows: rows.map((r) => columns.map((c) => cellValue(c.type, c.value(r)))),
  });
}

function pdfText(type: XlsxCellType, v: XlsxValue): string {
  if (v === null || v === undefined) return "";
  if (type === "money" && typeof v === "number") return rs(v);
  if (type === "date") return toDate(v) ? istDate(toDate(v)!) : String(v);
  if (type === "datetime") return toDate(v) ? istDateTime(toDate(v)!) : String(v);
  if (type === "percent" && typeof v === "number") return `${(v * 100).toFixed(1)}%`;
  if ((type === "integer" || type === "number") && typeof v === "number") return v.toLocaleString("en-IN");
  return v instanceof Date ? istDateTime(v) : String(v);
}

export function renderPdf(
  meta: { title: string; description: string; business: string; period: string | null; exportedAt: Date; exportedBy: string },
  columns: ExportColumn<unknown>[],
  rows: unknown[],
): Buffer {
  const doc = new PdfDocument({ title: meta.title, author: meta.business });
  doc.paragraph(meta.business, { font: "bold", size: 9, color: INK_2 });
  doc.paragraph(meta.title, { font: "bold", size: 16 });
  doc.y += 2;
  doc.paragraph(meta.description, { size: 9.5, color: INK_2 });
  if (meta.period) doc.paragraph(`Period: ${meta.period}`, { size: 9.5 });
  doc.paragraph(`Exported ${istDateTime(meta.exportedAt)} by ${meta.exportedBy}`, { size: 8.5, color: INK_2 });
  doc.y += 8;
  const cols: Column[] = columns.map((c) => ({
    header: c.header,
    width: (c.width ?? 14) * 6,
    align: c.type === "text" || c.type === "date" || c.type === "datetime" ? "left" : "right",
  }));
  const body: (string | TableCell)[][] = rows.map((r) => columns.map((c) => pdfText(c.type, c.value(r))));
  if (columns.some((c) => c.total)) {
    body.push(
      columns.map((c, i) => {
        if (!c.total) return i === 0 ? { text: "Total", font: "bold" as const } : "";
        const sum = rows.reduce<number>((s, r) => {
          const v = c.value(r);
          return s + (typeof v === "number" ? v : 0);
        }, 0);
        return { text: pdfText(c.type, sum), font: "bold" as const };
      }),
    );
  }
  doc.table(cols, body, { zebra: true });
  if (!rows.length) doc.paragraph("Nothing to show for these options.", { size: 9.5, color: INK_2 });
  return Buffer.from(doc.toBytes());
}

const EXT: Record<ExportFormat, string> = { csv: "csv", xlsx: "xlsx", pdf: "pdf" };
const fileSlug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "export";

/** Builds one export (already claimed as running). Never throws: a failure is stored on the row. */
async function buildOne(db: Db, row: DbRow): Promise<void> {
  try {
    const def = exportKind(row.kind);
    if (!def) throw new ExportProblem("This kind of download is no longer available.");
    const params = def.params ? def.params.parse(row.params) : {};
    const who = await db.execute<{ role: string | null }>(sql`select role from users where id = ${row.requested_by}`);
    const role = who.rows[0]?.role ?? "";
    // Checked again here: the staff member may have lost the permission since asking.
    if (!can(role, def.permission)) throw new ExportProblem("Your role can't download this any more. Ask the owner if you need it.");
    const rows = await def.rows(db, params, { userId: row.requested_by, role, revealPii: can(role, "pii.reveal") });
    if (rows.length > MAX_EXPORT_ROWS) throw new ExportProblem("There is too much data for one file. Choose a shorter period.");
    if (row.format === "pdf" && rows.length > MAX_PDF_ROWS)
      throw new ExportProblem(`A PDF can hold up to ${MAX_PDF_ROWS.toLocaleString("en-IN")} rows. Choose Excel or CSV, or a shorter period.`);
    const info = await db.execute<{ business: string | null; name: string | null }>(sql`
      select (select value->>'legalName' from settings where key = 'platform') as business,
        (select name from users where id = ${row.requested_by}) as name`);
    const business = info.rows[0]?.business || "NEIKart";
    const exportedAt = new Date();
    const period = def.period?.(params) ?? null;
    const heading = [row.title, ...(period ? [`Period: ${period}`] : []), `${business} · exported ${istDateTime(exportedAt)}`];
    const columns = def.columns as ExportColumn<unknown>[];
    const data =
      row.format === "csv"
        ? renderCsv(columns, rows)
        : row.format === "xlsx"
          ? renderXlsx({ heading, title: row.title }, columns, rows)
          : renderPdf({ title: row.title, description: def.description, business, period, exportedAt, exportedBy: info.rows[0]?.name ?? "staff" }, columns, rows);
    const stamp = exportedAt.toISOString().slice(0, 10);
    const fileName = `${fileSlug(row.title)}-${stamp}.${EXT[row.format]}`;
    const key = `exports/${stamp.slice(0, 7)}/${row.id}.${EXT[row.format]}`;
    await putObject("kyc", key, data, MIME[row.format]);
    await db.execute(sql`
      update exports set status = 'ready', storage_key = ${key}, file_name = ${fileName}, bytes = ${data.length},
        sha256 = ${createHash("sha256").update(data).digest("hex")}, row_count = ${rows.length}, error = null,
        finished_at = now(), expires_at = now() + make_interval(days => ${EXPORT_KEEP_DAYS})
      where id = ${row.id}`);
  } catch (e) {
    const plain = e instanceof ExportProblem ? e.message : "Something went wrong while making this file. Please try again.";
    if (!(e instanceof ExportProblem)) console.error(`export ${row.id} (${row.kind}) failed`, e instanceof Error ? e.message : e);
    await db.execute(sql`update exports set status = 'failed', error = ${plain}, finished_at = now() where id = ${row.id}`);
  }
}

/**
 * Builds queued exports, oldest first, up to `limit`. Rows stuck "running" for 10 minutes (a worker that died) are
 * tried again, at most 3 times. Several workers can run this at once (skip locked).
 */
export async function buildQueuedExports(db: Db, limit = 5): Promise<number> {
  let n = 0;
  for (; n < limit; n++) {
    const r = await db.execute<DbRow>(sql`
      update exports set status = 'running', started_at = now(), attempts = attempts + 1
      where id = (
        select id from exports
        where status = 'queued' or (status = 'running' and started_at < now() - interval '10 minutes' and attempts < 3)
        order by created_at for update skip locked limit 1)
      returning *`);
    const row = r.rows[0];
    if (!row) break;
    await buildOne(db, row);
  }
  // Gave up after 3 tries.
  await db.execute(sql`
    update exports set status = 'failed', error = 'Something went wrong while making this file. Please try again.', finished_at = now()
    where status = 'running' and started_at < now() - interval '10 minutes' and attempts >= 3`);
  return n;
}

/** Deletes files past their keep date. */
export async function expireExports(db: Db): Promise<number> {
  const r = await db.execute<{ id: string; storage_key: string | null }>(sql`
    select id, storage_key from exports where status = 'ready' and expires_at <= now() limit 100`);
  for (const x of r.rows) {
    if (x.storage_key) await deleteObject("kyc", x.storage_key).catch((e) => console.error("export delete", x.id, e instanceof Error ? e.message : e));
    await db.execute(sql`update exports set status = 'expired', storage_key = null where id = ${x.id}`);
  }
  return r.rows.length;
}

// Download links -----------------------------------------------------------------------------------------------

const linkKey = () => createHash("sha256").update(`neikart-export-link:${env.BETTER_AUTH_SECRET}`).digest();
const sign = (id: string, userId: string, exp: number) =>
  createHmac("sha256", linkKey()).update(`${id}.${userId}.${exp}`).digest("base64url");

/** A link to the file for this staff member, valid 15 minutes. Audited. */
export async function exportLink(db: Db, actor: AdminActor, id: string): Promise<{ url: string; fileName: string; expiresAt: string }> {
  const r = await db.execute<DbRow>(sql`select * from exports where id = ${id}`);
  const row = r.rows[0];
  if (!row || row.requested_by !== actor.user.id) throw new ORPCError("NOT_FOUND", { message: "Download not found." });
  const def = exportKind(row.kind);
  if (!def || !can(actor.adminRole, def.permission))
    throw new ORPCError("FORBIDDEN", { message: "Your role can't download this any more. Ask the owner if you need it." });
  if (row.status === "expired") throw new ORPCError("CONFLICT", { message: "This file was deleted after 7 days. Make it again." });
  if (row.status !== "ready" || !row.file_name)
    throw new ORPCError("CONFLICT", { message: row.status === "failed" ? (row.error ?? "This file couldn't be made.") : "This file is still being made. Try again in a moment." });
  const exp = Math.floor(Date.now() / 1000) + LINK_MINUTES * 60;
  await audit(db, actor, { action: "export.link", entityType: "export", entityId: id, after: { kind: row.kind, format: row.format } });
  return {
    url: `/admin/exports/${id}/file?exp=${exp}&sig=${sign(id, actor.user.id, exp)}`,
    fileName: row.file_name,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

/** Checks a link's signature and expiry for this user. */
export function verifyExportLink(id: string, userId: string, exp: string | undefined, sig: string | undefined): "ok" | "expired" | "bad" {
  const e = Number(exp);
  if (!sig || !Number.isSafeInteger(e)) return "bad";
  const want = Buffer.from(sign(id, userId, e));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return "bad";
  return e * 1000 < Date.now() ? "expired" : "ok";
}

export async function loadExport(db: Exec, id: string) {
  const r = await db.execute<DbRow>(sql`select * from exports where id = ${id}`);
  return r.rows[0] ?? null;
}

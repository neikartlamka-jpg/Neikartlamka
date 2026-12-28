/**
 * A small, dependency-free Excel (.xlsx, Office Open XML) writer for report exports (phase2plan.md 4.14: "Excel
 * files have real number and date cells and a totals row"). One sheet, inline strings, a few fixed styles, zipped
 * with node:zlib. Text never becomes a formula: only the totals row carries SUM() formulas (with cached values).
 */
import { crc32, deflateRawSync } from "node:zlib";

export type XlsxCellType = "text" | "number" | "integer" | "money" | "date" | "datetime" | "percent";

export interface XlsxColumn {
  header: string;
  type: XlsxCellType;
  /** Width in characters. */
  width?: number;
  /** Add this column up in the totals row (numbers and money only). */
  total?: boolean;
}

/** money: rupees as a number (2 decimals); date/datetime: a Date; percent: a fraction (0.25 = 25%). */
export type XlsxValue = string | number | Date | null | undefined;

export interface XlsxSheet {
  /** Shown above the table: title, period, export time… one line each. */
  heading: string[];
  columns: XlsxColumn[];
  rows: XlsxValue[][];
  sheetName?: string;
}

// Style ids, in the order of <cellXfs> below.
const S = { text: 0, head: 1, money: 2, date: 3, datetime: 4, integer: 5, percent: 6, number: 7, totalText: 8, totalMoney: 9, totalInteger: 10, totalNumber: 11, title: 12 };

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="4"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="dd mmm yyyy"/><numFmt numFmtId="166" formatCode="dd mmm yyyy hh:mm"/><numFmt numFmtId="167" formatCode="0.0%"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF1F6"/></patternFill></fill></fills>
<borders count="2"><border/><border><top style="thin"/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="13">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="3" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
</styleSheet>`;

const esc = (s: string) =>
  s
    // XML 1.0 can't carry most control characters at all, so they are dropped.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** "A", "B", … "Z", "AA", … */
export function columnName(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

const IST_OFFSET_MS = 330 * 60_000;
/** Excel's date serial for this moment as seen in India (days since 30 Dec 1899). */
export const excelSerial = (d: Date) => (d.getTime() + IST_OFFSET_MS) / 86_400_000 + 25_569;

function cell(ref: string, value: XlsxValue, type: XlsxCellType, style?: number): string {
  if (value === null || value === undefined || value === "") return "";
  const sid = style ?? S[type === "text" ? "text" : type];
  if (type === "date" || type === "datetime") {
    const d = value instanceof Date ? value : new Date(String(value));
    if (Number.isNaN(d.getTime())) return `<c r="${ref}" t="inlineStr" s="${S.text}"><is><t>${esc(String(value))}</t></is></c>`;
    return `<c r="${ref}" s="${sid}"><v>${excelSerial(d)}</v></c>`;
  }
  if (type !== "text" && typeof value === "number" && Number.isFinite(value)) return `<c r="${ref}" s="${sid}"><v>${value}</v></c>`;
  const text = value instanceof Date ? value.toISOString() : String(value);
  return `<c r="${ref}" t="inlineStr" s="${sid}"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
}

function sheetXml(sheet: XlsxSheet): string {
  const out: string[] = [];
  let r = 0;
  for (const [i, line] of sheet.heading.entries()) {
    r++;
    out.push(`<row r="${r}">${cell(`A${r}`, line, "text", i === 0 ? S.title : S.text)}</row>`);
  }
  if (sheet.heading.length) r++; // a blank line between the heading and the table
  const headRow = ++r;
  out.push(`<row r="${headRow}">${sheet.columns.map((c, i) => cell(`${columnName(i)}${headRow}`, c.header, "text", S.head)).join("")}</row>`);
  for (const row of sheet.rows) {
    r++;
    out.push(`<row r="${r}">${sheet.columns.map((c, i) => cell(`${columnName(i)}${r}`, row[i], c.type)).join("")}</row>`);
  }
  const firstData = headRow + 1;
  const lastData = r;
  if (sheet.columns.some((c) => c.total)) {
    r++;
    const cells = sheet.columns.map((c, i) => {
      const ref = `${columnName(i)}${r}`;
      if (i === 0 && !c.total) return `<c r="${ref}" t="inlineStr" s="${S.totalText}"><is><t>Total</t></is></c>`;
      if (!c.total) return `<c r="${ref}" s="${S.totalText}"/>`;
      const sum = sheet.rows.reduce((s, row) => s + (typeof row[i] === "number" ? (row[i] as number) : 0), 0);
      const cached = c.type === "money" ? Math.round(sum * 100) / 100 : sum;
      const style = c.type === "money" ? S.totalMoney : c.type === "integer" ? S.totalInteger : S.totalNumber;
      const formula = lastData >= firstData ? `<f>SUM(${columnName(i)}${firstData}:${columnName(i)}${lastData})</f>` : "";
      return `<c r="${ref}" s="${style}">${formula}<v>${cached}</v></c>`;
    });
    out.push(`<row r="${r}">${cells.join("")}</row>`);
  }
  const cols = sheet.columns
    .map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width ?? Math.min(48, Math.max(10, c.header.length + 2))}" customWidth="1"/>`)
    .join("");
  const lastCol = columnName(Math.max(0, sheet.columns.length - 1));
  const filter = sheet.columns.length ? `<autoFilter ref="A${headRow}:${lastCol}${Math.max(headRow, lastData)}"/>` : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headRow}" topLeftCell="A${headRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${cols}</cols><sheetData>${out.join("")}</sheetData>${filter}</worksheet>`;
}

/** Excel's rules for sheet names: at most 31 characters, none of : \ / ? * [ ]. */
export const sheetName = (s: string) => s.replace(/[:\\/?*[\]]/g, " ").trim().slice(0, 31) || "Sheet1";

/** The .xlsx file's bytes. */
export function buildXlsx(sheet: XlsxSheet): Buffer {
  const name = esc(sheetName(sheet.sheetName ?? "Sheet1"));
  const files: [string, string][] = [
    [
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    ],
    [
      "_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    ],
    [
      "docProps/core.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(sheet.heading[0] ?? "Export")}</dc:title><dc:creator>NEIKart</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().replace(/\.\d{3}Z$/, "Z")}</dcterms:created></cp:coreProperties>`,
    ],
    [
      "xl/workbook.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ],
    ["xl/styles.xml", STYLES],
    ["xl/worksheets/sheet1.xml", sheetXml(sheet)],
  ];
  return zip(files.map(([n, text]) => [n, Buffer.from(text, "utf8")]));
}

/** A plain ZIP (deflate) of the given files: what an .xlsx is. */
export function zip(files: [string, Buffer][]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  // A fixed DOS date (1 Jan 2026 00:00) so the same content gives the same bytes.
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name, "utf8");
    const packed = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc >>> 0, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, nameBuf, packed);

    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt16LE(dosTime, 12);
    dir.writeUInt16LE(dosDate, 14);
    dir.writeUInt32LE(crc >>> 0, 16);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(nameBuf.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, nameBuf);
    offset += local.length + nameBuf.length + packed.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, centralBuf, end]);
}

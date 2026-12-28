/**
 * A small PDF 1.4 writer with no dependencies: the two standard Helvetica fonts (no embedding), text, lines,
 * rectangles, wrapped text, simple tables that break across pages, and a correct cross-reference table.
 *
 * Coordinates are in points from the TOP-left of an A4 page; the writer flips them for PDF.
 * Text is WinAnsi (Latin-1 plus a few punctuation marks). Helvetica has no rupee sign, so write "Rs.".
 */

export type Font = "regular" | "bold";
export type Rgb = readonly [number, number, number];

/** NEIKart navy #022A6D and the greys used on the printed pages. */
export const NAVY: Rgb = [2 / 255, 42 / 255, 109 / 255];
export const INK: Rgb = [0.1, 0.1, 0.12];
export const INK_2: Rgb = [0.33, 0.35, 0.38];
export const LINE: Rgb = [0.84, 0.85, 0.87];
export const SUNKEN: Rgb = [0.95, 0.96, 0.97];

const A4: [number, number] = [595.28, 841.89];

// Advance widths (1/1000 em) of ASCII 32..126 from the Adobe Helvetica and Helvetica-Bold AFM files.
// prettier-ignore
const W_REGULAR = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
// prettier-ignore
const W_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

/** Characters outside Latin-1 that WinAnsiEncoding has, mapped to their byte. */
const WIN_ANSI: Record<string, number> = {
  "€": 128, "‚": 130, "„": 132, "…": 133, "‘": 145, "’": 146, "“": 147, "”": 148, "•": 149, "–": 150, "—": 151, "™": 153,
};

/** Text as WinAnsi bytes: "₹" becomes "Rs.", the minus sign a hyphen, anything else unknown a "?". */
export function toWinAnsi(s: string): number[] {
  const out: number[] = [];
  for (const ch of s.normalize("NFC")) {
    if (ch === "₹") {
      out.push(82, 115, 46);
      continue;
    }
    if (ch === "−") {
      out.push(45);
      continue;
    }
    const c = ch.codePointAt(0)!;
    if (c === 9 || c === 10 || c === 13) out.push(32);
    else if (c >= 32 && c <= 126) out.push(c);
    else if (c >= 160 && c <= 255) out.push(c);
    else out.push(WIN_ANSI[ch] ?? 63);
  }
  return out;
}

const SIZE_FACTOR = 1 / 1000;
export function textWidth(s: string, font: Font, size: number): number {
  const table = font === "bold" ? W_BOLD : W_REGULAR;
  let w = 0;
  for (const b of toWinAnsi(s)) w += b >= 32 && b <= 126 ? table[b - 32]! : b === 149 ? 350 : b === 151 ? 1000 : 556;
  return w * size * SIZE_FACTOR;
}

/** Splits text into lines that fit `width`. Words longer than a line are broken. Keeps explicit newlines. */
export function wrapText(s: string, width: number, font: Font, size: number): string[] {
  const lines: string[] = [];
  for (const para of s.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (textWidth(next, font, size) <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      // Break a word that is wider than the whole line.
      let rest = word;
      while (textWidth(rest, font, size) > width && rest.length > 1) {
        let n = rest.length - 1;
        while (n > 1 && textWidth(rest.slice(0, n), font, size) > width) n--;
        lines.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
}

/** A PDF string literal: ( ) and \ escaped, bytes above 126 as octal, so the file stays ASCII. */
function literal(s: string): string {
  let out = "(";
  for (const b of toWinAnsi(s)) {
    if (b === 40 || b === 41 || b === 92) out += `\\${String.fromCharCode(b)}`;
    else if (b > 126) out += `\\${b.toString(8).padStart(3, "0")}`;
    else out += String.fromCharCode(b);
  }
  return `${out})`;
}

const n = (v: number) => (Math.round(v * 100) / 100).toString();
const rgb = (c: Rgb) => c.map((x) => n(x)).join(" ");

export interface TextOptions {
  font?: Font;
  size?: number;
  color?: Rgb;
  align?: "left" | "right" | "center";
  /** Width of the box for right/center alignment. */
  width?: number;
}

export interface Column {
  header: string;
  width: number;
  align?: "left" | "right";
}

export interface TableCell {
  text: string;
  font?: Font;
  /** Smaller grey lines under the main text (e.g. SKU, tax rate). */
  sub?: string;
}

export class PdfDocument {
  readonly width = A4[0];
  readonly height = A4[1];
  readonly margin: number;
  /** Where the next block goes, in points from the top of the current page. */
  y: number;
  private pages: string[][] = [];
  private onNewPage: ((doc: PdfDocument) => void) | null = null;

  constructor(
    private readonly meta: { title: string; author?: string },
    opts: { margin?: number } = {},
  ) {
    this.margin = opts.margin ?? 40;
    this.y = this.margin;
    this.addPage();
  }

  get contentWidth() {
    return this.width - this.margin * 2;
  }
  get bottom() {
    return this.height - this.margin;
  }
  get pageCount() {
    return this.pages.length;
  }

  /** Runs on every page added after this call (e.g. a running header). */
  setPageHeader(fn: (doc: PdfDocument) => void) {
    this.onNewPage = fn;
  }

  addPage() {
    this.pages.push([]);
    this.y = this.margin;
    this.onNewPage?.(this);
  }

  /** Starts a new page if `h` more points don't fit on this one. */
  ensure(h: number) {
    if (this.y + h > this.bottom) this.addPage();
  }

  private op(s: string) {
    this.pages[this.pages.length - 1]!.push(s);
  }

  /** Draws one line of text with its baseline at `y` (from the top). */
  text(str: string, x: number, y: number, o: TextOptions = {}) {
    const font = o.font ?? "regular";
    const size = o.size ?? 10;
    let left = x;
    if (o.align && o.align !== "left" && o.width !== undefined) {
      const w = textWidth(str, font, size);
      left = o.align === "right" ? x + o.width - w : x + (o.width - w) / 2;
    }
    this.op(`BT /${font === "bold" ? "F2" : "F1"} ${n(size)} Tf ${rgb(o.color ?? INK)} rg ${n(left)} ${n(this.height - y)} Td ${literal(str)} Tj ET`);
  }

  /** Wrapped text from the cursor; moves the cursor down. Returns the height used. */
  paragraph(str: string, o: TextOptions & { x?: number; width?: number; lineGap?: number } = {}) {
    const size = o.size ?? 10;
    const lh = size * 1.3 + (o.lineGap ?? 0);
    const x = o.x ?? this.margin;
    const width = o.width ?? this.contentWidth - (x - this.margin);
    const lines = wrapText(str, width, o.font ?? "regular", size);
    for (const line of lines) {
      this.ensure(lh);
      this.text(line, x, this.y + size, { ...o, width });
      this.y += lh;
    }
    return lines.length * lh;
  }

  line(x1: number, y1: number, x2: number, y2: number, o: { width?: number; color?: Rgb } = {}) {
    this.op(`${n(o.width ?? 0.5)} w ${rgb(o.color ?? LINE)} RG ${n(x1)} ${n(this.height - y1)} m ${n(x2)} ${n(this.height - y2)} l S`);
  }

  rect(x: number, y: number, w: number, h: number, o: { fill?: Rgb; stroke?: Rgb; width?: number } = {}) {
    const box = `${n(x)} ${n(this.height - y - h)} ${n(w)} ${n(h)} re`;
    if (o.fill && o.stroke) this.op(`${n(o.width ?? 0.5)} w ${rgb(o.fill)} rg ${rgb(o.stroke)} RG ${box} B`);
    else if (o.fill) this.op(`${rgb(o.fill)} rg ${box} f`);
    else this.op(`${n(o.width ?? 0.5)} w ${rgb(o.stroke ?? LINE)} RG ${box} S`);
  }

  /** A full-width rule at the cursor. */
  rule(o: { width?: number; color?: Rgb; gap?: number } = {}) {
    this.line(this.margin, this.y, this.width - this.margin, this.y, o);
    this.y += o.gap ?? 8;
  }

  /**
   * A table from the cursor. Cells wrap inside their column; a row that doesn't fit moves to the next page and the
   * header row is repeated there. Column widths are scaled to the content width if they add up to more.
   */
  table(columns: Column[], rows: (string | TableCell)[][], o: { size?: number; zebra?: boolean } = {}) {
    const size = o.size ?? 8.5;
    const lh = size * 1.3;
    const pad = 4;
    const total = columns.reduce((s, c) => s + c.width, 0);
    const scale = total > this.contentWidth ? this.contentWidth / total : 1;
    const cols = columns.map((c) => ({ ...c, width: c.width * scale }));
    const header = () => {
      const lines = cols.map((c) => wrapText(c.header, c.width - pad * 2, "bold", size));
      const h = Math.max(...lines.map((l) => l.length)) * lh + pad * 2;
      this.ensure(h + lh * 2);
      this.rect(this.margin, this.y, this.contentWidth, h, { fill: SUNKEN });
      let x = this.margin;
      cols.forEach((c, i) => {
        lines[i]!.forEach((l, k) =>
          this.text(l, x + pad, this.y + pad + size + k * lh, { font: "bold", size, color: INK_2, align: c.align, width: c.width - pad * 2 }),
        );
        x += c.width;
      });
      this.y += h;
      this.line(this.margin, this.y, this.width - this.margin, this.y, { color: INK_2 });
    };
    header();
    rows.forEach((row, r) => {
      const cells = row.map((c) => (typeof c === "string" ? { text: c } : c));
      const laid = cells.map((c, i) => {
        const w = cols[i]!.width - pad * 2;
        return {
          main: wrapText(c.text, w, c.font ?? "regular", size),
          sub: c.sub ? wrapText(c.sub, w, "regular", size - 1) : [],
          font: c.font ?? "regular",
        };
      });
      const h = Math.max(...laid.map((l) => l.main.length * lh + l.sub.length * (size - 1) * 1.3)) + pad * 2;
      if (this.y + h > this.bottom) {
        this.addPage();
        header();
      }
      if (o.zebra && r % 2 === 1) this.rect(this.margin, this.y, this.contentWidth, h, { fill: [0.98, 0.98, 0.99] });
      let x = this.margin;
      laid.forEach((l, i) => {
        const c = cols[i]!;
        let ty = this.y + pad + size;
        for (const line of l.main) {
          this.text(line, x + pad, ty, { font: l.font, size, align: c.align, width: c.width - pad * 2 });
          ty += lh;
        }
        for (const line of l.sub) {
          this.text(line, x + pad, ty - 1, { size: size - 1, color: INK_2, align: c.align, width: c.width - pad * 2 });
          ty += (size - 1) * 1.3;
        }
        x += c.width;
      });
      this.y += h;
      this.line(this.margin, this.y, this.width - this.margin, this.y);
    });
  }

  /** Label/value pairs right-aligned in a box of `width` at the right margin (totals). */
  totals(pairs: { label: string; value: string; bold?: boolean }[], width = 220, size = 9.5) {
    const x = this.width - this.margin - width;
    const lh = size * 1.6;
    for (const p of pairs) {
      this.ensure(lh);
      if (p.bold) this.line(x, this.y, x + width, this.y, { color: INK_2 });
      const font = p.bold ? "bold" : "regular";
      this.text(p.label, x, this.y + size + 3, { font, size, color: p.bold ? INK : INK_2 });
      this.text(p.value, x, this.y + size + 3, { font, size, align: "right", width });
      this.y += lh;
    }
  }

  /** The finished file. */
  toBytes(): Uint8Array {
    const objects: string[] = [];
    // Object numbers start at 1, so the new length is the new object's number.
    const add = (body: string) => objects.push(body);
    const catalog = add(""); // 1, filled below
    const pagesObj = add(""); // 2
    const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    const kids: number[] = [];
    for (const ops of this.pages) {
      const stream = ops.join("\n");
      const contents = add(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`);
      kids.push(
        add(
          `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${n(this.width)} ${n(this.height)}] ` +
            `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${contents} 0 R >>`,
        ),
      );
    }
    objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
    const info = add(
      `<< /Title ${literal(this.meta.title)} /Producer (NEIKart) ${this.meta.author ? `/Author ${literal(this.meta.author)} ` : ""}>>`,
    );

    // "%" + four bytes above 127 tells tools the file is binary.
    let out = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      offsets.push(Buffer.byteLength(out, "latin1"));
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = Buffer.byteLength(out, "latin1");
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return new Uint8Array(Buffer.from(out, "latin1"));
  }
}

/** "Rs. 1,234.50" in Indian digit grouping. */
export function rs(paise: number): string {
  const neg = paise < 0;
  const abs = Math.abs(Math.round(paise));
  const whole = Math.floor(abs / 100).toString();
  const last3 = whole.slice(-3);
  const rest = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}Rs. ${rest ? `${rest},${last3}` : last3}.${String(abs % 100).padStart(2, "0")}`;
}

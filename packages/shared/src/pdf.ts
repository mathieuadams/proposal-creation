import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { IntakeAnswers } from './types';

export interface MergeInput {
  templateId: string;
  bytes: Uint8Array | ArrayBuffer;
}

export interface MergeOutput {
  bytes: Uint8Array;
  pageCount: number;
  sectionPages: { templateId: string; from: number; to: number }[];
}

/**
 * Merge section PDFs in order. Used by the browser (live preview) and the compile
 * worker (official file) so both produce identical page order.
 */
export async function mergeSections(inputs: MergeInput[], opts: { cover?: Uint8Array; title?: string } = {}): Promise<MergeOutput> {
  const out = await PDFDocument.create();
  if (opts.title) out.setTitle(opts.title);
  out.setProducer('Proposal Builder');
  const sectionPages: MergeOutput['sectionPages'] = [];
  const all: MergeInput[] = opts.cover ? [{ templateId: 'GENERATED-COVER', bytes: opts.cover }, ...inputs] : inputs;
  for (const input of all) {
    const src = await PDFDocument.load(input.bytes, { ignoreEncryption: true, updateMetadata: false });
    const pages = await out.copyPages(src, src.getPageIndices());
    const from = out.getPageCount() + 1;
    pages.forEach((p) => out.addPage(p));
    sectionPages.push({ templateId: input.templateId, from, to: out.getPageCount() });
  }
  const bytes = await out.save({ useObjectStreams: true });
  return { bytes, pageCount: out.getPageCount(), sectionPages };
}

/** Copy a 1-based inclusive page range (or several) into a new PDF. */
export async function extractPages(source: Uint8Array | ArrayBuffer, ranges: { from: number; to: number }[]): Promise<Uint8Array> {
  const src = await PDFDocument.load(source, { ignoreEncryption: true, updateMetadata: false });
  const total = src.getPageCount();
  const indices: number[] = [];
  for (const r of ranges) {
    if (!Number.isInteger(r.from) || !Number.isInteger(r.to) || r.from < 1 || r.to > total || r.from > r.to) {
      throw new RangeError(`Invalid page range ${r.from}-${r.to} (document has ${total} pages)`);
    }
    for (let i = r.from; i <= r.to; i++) indices.push(i - 1);
  }
  const out = await PDFDocument.create();
  const pages = await out.copyPages(src, indices);
  pages.forEach((p) => out.addPage(p));
  return out.save({ useObjectStreams: true });
}

export async function countPages(bytes: Uint8Array | ArrayBuffer): Promise<number> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  return doc.getPageCount();
}

/** Simple generated cover page carrying the main intake fields (letter size). */
export async function makeCoverPage(
  intake: IntakeAnswers,
  meta: { number: string; version: number; date: string; companyName?: string },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const ink = rgb(0.1, 0.1, 0.12);
  const quiet = rgb(0.4, 0.4, 0.45);
  if (meta.companyName) page.drawText(meta.companyName, { x: 56, y: 720, size: 12, font: bold, color: quiet });
  page.drawText(String(intake.projectName ?? 'Untitled project'), { x: 56, y: 640, size: 26, font: bold, color: ink, maxWidth: 500 });
  page.drawText(`SCADA proposal ${meta.number} · version ${meta.version}`, { x: 56, y: 608, size: 13, font, color: ink });
  const rows: [string, unknown][] = [
    ['Proposal type', intake.proposalType],
    ['Site type', intake.siteType],
    ['MW rating', intake.mwRating],
    ['Project owner', intake.projectOwner],
    ['Opportunity owner', intake.opportunityOwner],
    ['Location', intake.siteLocation],
    ['Interconnection', intake.interconnectionUtility],
    ['SCADA HMI', intake.hmiPreference],
    ['Estimated COD', intake.codDate],
    ['Proposal due', intake.proposalDueDate],
  ];
  let y = 540;
  for (const [label, value] of rows) {
    if (value === undefined || value === null || value === '') continue;
    page.drawText(label, { x: 56, y, size: 11, font, color: quiet });
    page.drawText(Array.isArray(value) ? value.join(', ') : String(value), { x: 200, y, size: 11, font, color: ink, maxWidth: 356 });
    y -= 22;
  }
  page.drawText(`Generated ${meta.date}`, { x: 56, y: 56, size: 9, font, color: quiet });
  return doc.save();
}

/**
 * Merge a page-level layout. `sources` maps "<src>@<v>" to that source's PDF bytes.
 * Each source is parsed once however many of its pages are used.
 */
export async function mergePages(
  sources: Map<string, Uint8Array | ArrayBuffer>,
  pages: { src: string; v: number; p: number }[],
  opts: { cover?: Uint8Array; title?: string } = {},
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const out = await PDFDocument.create();
  if (opts.title) out.setTitle(opts.title);
  out.setProducer('Proposal Builder');
  if (opts.cover) {
    const c = await PDFDocument.load(opts.cover);
    (await out.copyPages(c, c.getPageIndices())).forEach((p) => out.addPage(p));
  }
  const loaded = new Map<string, PDFDocument>();
  // Copy runs of pages from the same source in one call to keep shared resources together.
  let i = 0;
  while (i < pages.length) {
    const k = `${pages[i]!.src}@${pages[i]!.v}`;
    let j = i;
    while (j + 1 < pages.length && `${pages[j + 1]!.src}@${pages[j + 1]!.v}` === k) j++;
    let doc = loaded.get(k);
    if (!doc) {
      const bytes = sources.get(k);
      if (!bytes) throw new Error(`Missing source ${k}`);
      doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      loaded.set(k, doc);
    }
    const idx = pages.slice(i, j + 1).map((x) => {
      if (x.p < 1 || x.p > doc!.getPageCount()) throw new RangeError(`${k} has no page ${x.p}`);
      return x.p - 1;
    });
    (await out.copyPages(doc, idx)).forEach((p) => out.addPage(p));
    i = j + 1;
  }
  const bytes = await out.save({ useObjectStreams: true });
  return { bytes, pageCount: out.getPageCount() };
}

/**
 * Render lightweight markdown to letter-size PDF pages for free-form appendix text.
 * Supports: # / ## / ### headings, paragraphs, "- " bullets, "1. " numbered items,
 * **bold** inline, and pipe tables (| a | b |).
 */
export async function renderTextDoc(markdown: string, title?: string): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const doc = await PDFDocument.create();
  doc.setProducer('Proposal Builder');
  if (title) doc.setTitle(title);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.1, 0.1, 0.12);
  const rule = rgb(0.75, 0.77, 0.8);
  const W = 612;
  const H = 792;
  const M = 56;
  const maxW = W - 2 * M;
  let page = doc.addPage([W, H]);
  let y = H - M;

  const okChar = new Map<string, boolean>();
  const clean = (s: string) =>
    [...s.replace(/\t/g, '    ').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/→/g, '->')]
      .map((ch) => {
        if (!okChar.has(ch)) {
          try {
            regular.encodeText(ch);
            okChar.set(ch, true);
          } catch {
            okChar.set(ch, false);
          }
        }
        return okChar.get(ch) ? ch : '?';
      })
      .join('');

  const ensure = (h: number) => {
    if (y - h < M) {
      page = doc.addPage([W, H]);
      y = H - M;
    }
  };

  type Run = { text: string; bold: boolean };
  const runs = (line: string, forceBold = false): Run[] =>
    clean(line)
      .split(/(\*\*[^*]+\*\*)/g)
      .filter(Boolean)
      .map((t) => (t.startsWith('**') && t.endsWith('**') ? { text: t.slice(2, -2), bold: true } : { text: t, bold: forceBold }));

  /** Word-wrap runs into lines no wider than `width`. */
  const wrap = (rs: Run[], size: number, width: number): Run[][] => {
    const lines: Run[][] = [[]];
    let lineW = 0;
    for (const r of rs) {
      const f = r.bold ? bold : regular;
      for (const word of r.text.split(/(\s+)/)) {
        if (!word) continue;
        const ww = f.widthOfTextAtSize(word, size);
        if (lineW + ww > width && lineW > 0 && word.trim()) {
          lines.push([]);
          lineW = 0;
        }
        if (lineW === 0 && !word.trim()) continue;
        lines[lines.length - 1]!.push({ text: word, bold: r.bold });
        lineW += ww;
      }
    }
    return lines;
  };

  const drawLines = (lines: Run[][], x: number, size: number, lead: number) => {
    for (const l of lines) {
      ensure(lead);
      let cx = x;
      for (const r of l) {
        const f = r.bold ? bold : regular;
        page.drawText(r.text, { x: cx, y: y - size, size, font: f, color: ink });
        cx += f.widthOfTextAtSize(r.text, size);
      }
      y -= lead;
    }
  };

  const src = markdown.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < src.length) {
    const line = src[i]!;
    const t = line.trim();
    if (!t) {
      y -= 6;
      i++;
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(t);
    if (h) {
      const size = [18, 14, 12][h[1]!.length - 1]!;
      y -= 6;
      drawLines(wrap(runs(h[2]!, true), size, maxW), M, size, size * 1.35);
      y -= 4;
      i++;
      continue;
    }
    if (t.startsWith('|')) {
      const rows: string[][] = [];
      while (i < src.length && src[i]!.trim().startsWith('|')) {
        const cells = src[i]!.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      const cols = Math.max(...rows.map((r) => r.length));
      const cw = maxW / cols;
      const size = 9.5;
      rows.forEach((r, ri) => {
        const wrapped = Array.from({ length: cols }, (_, c) => wrap(runs(r[c] ?? '', ri === 0), size, cw - 8));
        const rowH = Math.max(...wrapped.map((w) => w.length)) * size * 1.3 + 6;
        ensure(rowH);
        const top = y;
        wrapped.forEach((w, c) => {
          y = top - 3;
          drawLines(w, M + c * cw + 4, size, size * 1.3);
        });
        y = top - rowH;
        page.drawLine({ start: { x: M, y }, end: { x: M + maxW, y }, thickness: ri === 0 ? 0.9 : 0.4, color: rule });
      });
      y -= 8;
      continue;
    }
    const b = /^(-|\*|\d+\.)\s+(.*)$/.exec(t);
    if (b) {
      const size = 11;
      const marker = /\d/.test(b[1]!) ? b[1]! : '•';
      ensure(size * 1.4);
      page.drawText(clean(marker), { x: M + 6, y: y - size, size, font: regular, color: ink });
      drawLines(wrap(runs(b[2]!), size, maxW - 24), M + 24, size, size * 1.4);
      i++;
      continue;
    }
    // Paragraph: join following non-special lines.
    const para: string[] = [t];
    i++;
    while (i < src.length && src[i]!.trim() && !/^(#{1,3}\s|\||-\s|\*\s|\d+\.\s)/.test(src[i]!.trim())) para.push(src[i++]!.trim());
    drawLines(wrap(runs(para.join(' ')), 11, maxW), M, 11, 11 * 1.45);
    y -= 6;
  }
  const bytes = await doc.save();
  return { bytes, pageCount: doc.getPageCount() };
}

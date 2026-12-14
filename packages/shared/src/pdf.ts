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

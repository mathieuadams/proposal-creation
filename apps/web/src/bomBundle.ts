import { utils, writeFile } from 'xlsx';
import { APPENDIX_PREFIX, aggregateBom, bomUnits, type BomSection, type CombinedBomRow, type IntakeAnswers, type PageRef, type TemplateMeta } from '@proposal/shared';
import { api } from './api';

const versionsCache = new Map<string, Promise<Awaited<ReturnType<typeof api.template>>>>();
const templateDetail = (src: string) => {
  let p = versionsCache.get(src);
  if (!p) {
    p = api.template(src);
    p.catch(() => versionsCache.delete(src));
    versionsCache.set(src, p);
  }
  return p;
};
/** Forget cached BOMs (after a section's BOM or settings change). */
export const clearBomCache = (src?: string) => (src ? versionsCache.delete(src) : versionsCache.clear());

/**
 * BOM sections for a layout, in layout order: each engineering section version's lines and the number
 * of units from the intake answers (e.g. 2 FNEs, 1 MET station).
 */
export async function bomSectionsFor(pages: PageRef[], intake: IntakeAnswers, library: Map<string, TemplateMeta>): Promise<BomSection[]> {
  const keys = [...new Set(pages.filter((x) => !x.src.startsWith(APPENDIX_PREFIX) && library.get(x.src)?.docType === 'engineering').map((x) => `${x.src}@${x.v}`))];
  const out: BomSection[] = [];
  for (const k of keys) {
    const at = k.lastIndexOf('@');
    const src = k.slice(0, at);
    const v = Number(k.slice(at + 1));
    const d = await templateDetail(src);
    const lines = d.versions.find((x) => x.version === v)?.bom ?? [];
    if (!lines.length) continue;
    out.push({ src, title: d.template.title, unitName: d.template.bomUnitName, lines, units: bomUnits(d.template, intake) });
  }
  return out;
}

const sheetName = (s: string, used: Set<string>) => {
  let base = s.replace(/[\\/?*[\]:]/g, ' ').slice(0, 28).trim() || 'Sheet';
  let n = base;
  let i = 2;
  while (used.has(n.toLowerCase())) n = `${base.slice(0, 25)} (${i++})`;
  used.add(n.toLowerCase());
  return n;
};

const safe = (s: string) => s.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim();
/** BOM file naming convention: "BOM - <project name> - <project number>.xlsx". */
export function bomFileName(p: { name: string; projectName?: string; projectNumber?: string }, suffix = ''): string {
  return `BOM - ${safe(p.projectName || p.name)} - ${safe(p.projectNumber ?? '')}${suffix}.xlsx`;
}
export const bomHeading = (p: { name: string; projectName?: string; projectNumber?: string }, suffix = '') =>
  `BOM - ${p.projectName || p.name} - ${p.projectNumber ?? ''}${suffix}`;

/** Excel workbook: a Roll-up tab (counts + totals, one column per section) and one detailed tab per section. */
export function downloadBomWorkbook(fileName: string, heading: string, sections: BomSection[], rows: CombinedBomRow[] = aggregateBom(sections)) {
  const wb = utils.book_new();
  const used = new Set<string>();

  const roll: (string | number)[][] = [
    [heading],
    [`Generated ${new Date().toLocaleString()}`],
    [],
    ['Section', 'Units', 'Unit', 'Lines'],
    ...sections.map((s) => [s.title ? `${s.src} — ${s.title}` : s.src, s.units ?? 1, s.unitName ?? 'unit', s.lines.length]),
    [],
    ['#', 'Manufacturer', 'Part number', 'Description', 'Total qty', 'Unit', ...sections.map((s) => s.src)],
    ...rows.map((r, i) => [i + 1, r.manufacturer, r.partNumber, r.description, r.qty, r.unit, ...sections.map((s) => r.usedIn.find((u) => u.src === s.src)?.qty ?? '')]),
  ];
  const ws = utils.aoa_to_sheet(roll);
  ws['!cols'] = [{ wch: 4 }, { wch: 22 }, { wch: 24 }, { wch: 46 }, { wch: 10 }, { wch: 6 }, ...sections.map(() => ({ wch: 16 }))];
  utils.book_append_sheet(wb, ws, sheetName('Roll-up', used));

  for (const s of sections) {
    const units = s.units ?? 1;
    const data: (string | number)[][] = [
      [s.title ? `${s.src} — ${s.title}` : s.src],
      [`Units: ${units} ${s.unitName ?? 'unit'}${units === 1 ? '' : 's'}`],
      [],
      ['Manufacturer', 'Part number', 'Description', 'Qty per unit', 'Units', 'Extended qty', 'Unit'],
      ...s.lines.map((l) => [l.manufacturer, l.partNumber, l.description, l.qty, units, l.qty * units, l.unit ?? 'ea']),
    ];
    const sh = utils.aoa_to_sheet(data);
    sh['!cols'] = [{ wch: 22 }, { wch: 24 }, { wch: 46 }, { wch: 12 }, { wch: 8 }, { wch: 12 }, { wch: 6 }];
    utils.book_append_sheet(wb, sh, sheetName(s.src, used));
  }
  writeFile(wb, fileName);
}

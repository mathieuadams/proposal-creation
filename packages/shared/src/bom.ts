import type { BomLine } from './types';

export interface CombinedBomRow {
  manufacturer: string;
  partNumber: string;
  description: string;
  unit: string;
  qty: number;
  /** Section ids that call for this part, with their quantity. */
  usedIn: { src: string; qty: number }[];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Split one CSV line, honouring double quotes. */
function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',' || ch === '\t' || ch === ';') {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const HEADERS: Record<keyof BomLine, string[]> = {
  partNumber: ['partnumber', 'pn', 'part', 'partno', 'mpn', 'model', 'catalognumber'],
  manufacturer: ['manufacturer', 'mfr', 'mfg', 'vendor', 'make', 'brand'],
  description: ['description', 'desc', 'item', 'name'],
  qty: ['qty', 'quantity', 'count', 'qtyper'],
  unit: ['unit', 'uom', 'units'],
};

/** Parse a BOM from CSV/TSV text. Header row names are matched loosely (Part Number, Mfr, Qty, …). */
export function parseBomCsv(text: string): { lines: BomLine[]; errors: string[] } {
  const rows = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim());
  const errors: string[] = [];
  if (!rows.length) return { lines: [], errors: ['The file is empty'] };
  const head = splitCsv(rows[0]!).map(norm);
  const col = (k: keyof BomLine) => head.findIndex((h) => HEADERS[k].includes(h));
  const idx = { partNumber: col('partNumber'), manufacturer: col('manufacturer'), description: col('description'), qty: col('qty'), unit: col('unit') };
  if (idx.partNumber < 0 || idx.qty < 0) return { lines: [], errors: ['Header row needs at least "Part Number" and "Qty" columns'] };
  const lines: BomLine[] = [];
  rows.slice(1).forEach((r, i) => {
    const c = splitCsv(r);
    const pn = c[idx.partNumber] ?? '';
    const qty = Number((c[idx.qty] ?? '').replace(/,/g, ''));
    if (!pn) return;
    if (!Number.isFinite(qty) || qty < 0) {
      errors.push(`Row ${i + 2}: quantity "${c[idx.qty] ?? ''}" is not a number`);
      return;
    }
    lines.push({
      partNumber: pn.slice(0, 120),
      manufacturer: (idx.manufacturer >= 0 ? c[idx.manufacturer] ?? '' : '').slice(0, 120),
      description: (idx.description >= 0 ? c[idx.description] ?? '' : '').slice(0, 300),
      qty,
      ...(idx.unit >= 0 && c[idx.unit] ? { unit: c[idx.unit]!.slice(0, 20) } : {}),
    });
  });
  return { lines, errors };
}

/** Validate BOM lines coming from an API body. */
export function cleanBomLines(raw: unknown): BomLine[] {
  if (!Array.isArray(raw) || raw.length > 2000) throw new Error('lines must be an array (max 2000)');
  return raw.map((l: Partial<BomLine>, i) => {
    const partNumber = String(l?.partNumber ?? '').trim().slice(0, 120);
    const qty = Number(l?.qty);
    if (!partNumber) throw new Error(`Line ${i + 1}: part number is required`);
    if (!Number.isFinite(qty) || qty < 0) throw new Error(`Line ${i + 1}: quantity must be a number`);
    return {
      partNumber,
      manufacturer: String(l.manufacturer ?? '').trim().slice(0, 120),
      description: String(l.description ?? '').trim().slice(0, 300),
      qty,
      ...(l.unit ? { unit: String(l.unit).trim().slice(0, 20) } : {}),
    };
  });
}

/** Sum quantities of the same part (manufacturer + part number) across sections. */
export function aggregateBom(sections: { src: string; lines: BomLine[] }[]): CombinedBomRow[] {
  const map = new Map<string, CombinedBomRow>();
  for (const s of sections) {
    for (const l of s.lines) {
      const k = `${norm(l.manufacturer)}|${norm(l.partNumber)}`;
      const row = map.get(k) ?? { manufacturer: l.manufacturer, partNumber: l.partNumber, description: l.description, unit: l.unit ?? 'ea', qty: 0, usedIn: [] };
      row.qty += l.qty;
      const u = row.usedIn.find((x) => x.src === s.src);
      if (u) u.qty += l.qty;
      else row.usedIn.push({ src: s.src, qty: l.qty });
      if (!row.description && l.description) row.description = l.description;
      map.set(k, row);
    }
  }
  return [...map.values()].sort((a, b) => a.manufacturer.localeCompare(b.manufacturer) || a.partNumber.localeCompare(b.partNumber));
}

const esc = (s: string) => s.replace(/\|/g, '/');

/** Markdown for the combined BOM page(s); rendered with renderTextDoc. */
export function bomMarkdown(rows: CombinedBomRow[], title = 'Combined bill of materials'): string {
  const total = rows.reduce((n, r) => n + r.qty, 0);
  return [
    `# ${title}`,
    `${rows.length} line items, ${total} units in total. Quantities are summed across every engineering section in this proposal.`,
    '',
    '| # | Manufacturer | Part number | Description | Qty | Used in |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      (r, i) =>
        `| ${i + 1} | ${esc(r.manufacturer)} | **${esc(r.partNumber)}** | ${esc(r.description)} | ${r.qty} ${esc(r.unit)} | ${r.usedIn.map((u) => `${u.src} (${u.qty})`).join(', ')} |`,
    ),
  ].join('\n');
}

export function bomCsv(rows: CombinedBomRow[]): string {
  const q = (s: string | number) => `"${String(s).replace(/"/g, '""')}"`;
  return [
    ['Manufacturer', 'Part Number', 'Description', 'Qty', 'Unit', 'Used in'].map(q).join(','),
    ...rows.map((r) => [r.manufacturer, r.partNumber, r.description, r.qty, r.unit, r.usedIn.map((u) => `${u.src} (${u.qty})`).join('; ')].map(q).join(',')),
  ].join('\n');
}

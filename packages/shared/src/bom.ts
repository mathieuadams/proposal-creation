import type { BomLine, BomSource, IntakeAnswers, TemplateMeta } from './types';
export type { BomSource };

export interface CombinedBomRow {
  manufacturer: string;
  partNumber: string;
  description: string;
  unit: string;
  qty: number;
  major: boolean;
  /** Section ids that call for this part: extended quantity, quantity per unit and number of units. */
  usedIn: { src: string; qty: number; perUnit: number; units: number }[];
}

/** Number of BOM units a section needs for these intake answers (sum of its multiplier fields; 1 when none). */
export function bomUnits(meta: Pick<TemplateMeta, 'bomMultiplierFields'> | undefined, intake: IntakeAnswers): number {
  const fields = meta?.bomMultiplierFields ?? [];
  if (!fields.length) return 1;
  return fields.reduce((n, f) => {
    const v = Number(intake[f]);
    return n + (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
  }, 0);
}

export interface BomSection {
  src: string;
  title?: string;
  unitName?: string;
  lines: BomLine[];
  /** Units of this section's BOM (from the intake form). Default 1. */
  units?: number;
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

/** Equipment words that make a part a major component when the spreadsheet does not say. */
const MAJOR_RE =
  /\b(switch|switches|rtac|automation controller|controller|plc|firewall|ups|server|servers|computer|datalogger|gateway|router|relay|revenue meter|power quality meter|inverter|hmi|workstation|weather transmitter|weather station|pyranometer|albedometer|gps clock|time server|satellite clock)\b/i;

export function isMajorPart(l: Pick<BomLine, 'description' | 'partNumber'>): boolean {
  return MAJOR_RE.test(`${l.description} ${l.partNumber}`);
}

const CATEGORY_HEADERS = ['category', 'class', 'type', 'group', 'major', 'majorcomponent', 'majorminor', 'itemtype'];

/** Read a Category/Major cell: "Major", "Equipment", "Y", "Yes", "X", "true" → major; "Minor", "Material", "N" → not. */
function majorFromCell(v: string): boolean | undefined {
  const t = v.trim().toLowerCase();
  if (!t) return undefined;
  if (/^(y|yes|x|true|1|major|major component|equipment|main)$/.test(t) || /major|equipment/.test(t)) return true;
  if (/^(n|no|false|0)$/.test(t) || /minor|material|accessor|consumable|misc|hardware/.test(t)) return false;
  return undefined;
}

const HEADERS: Record<Exclude<keyof BomLine, 'major'>, string[]> = {
  partNumber: ['partnumber', 'pn', 'part', 'partno', 'mpn', 'model', 'catalognumber'],
  manufacturer: ['manufacturer', 'mfr', 'mfg', 'vendor', 'make', 'brand'],
  description: ['description', 'desc', 'item', 'name'],
  qty: ['qty', 'quantity', 'count', 'qtyper'],
  unit: ['unit', 'uom', 'units'],
};

/** Parse a BOM from CSV/TSV text. Header row names are matched loosely (Part Number, Mfr, Qty, …). */
/** Parse a BOM from CSV/TSV text. Header row names are matched loosely (Part Number, Mfr, Qty, …). */
export function parseBomCsv(text: string): { lines: BomLine[]; errors: string[] } {
  const rows = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.trim())
    .map(splitCsv);
  return parseBomRows(rows);
}

/**
 * Parse BOM rows from a spreadsheet (cells as text or numbers). The header row is found in the first
 * 20 rows, so title rows above the table are fine. Row numbers in errors match the spreadsheet.
 */
export function parseBomRows(rows: unknown[][]): { lines: BomLine[]; errors: string[]; headerRow?: number } {
  const cell = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
  if (!rows.length) return { lines: [], errors: ['The file is empty'] };
  let h = -1;
  let idx = { partNumber: -1, manufacturer: -1, description: -1, qty: -1, unit: -1, category: -1 };
  for (let r = 0; r < Math.min(rows.length, 20) && h < 0; r++) {
    const head = (rows[r] ?? []).map((c) => norm(cell(c)));
    const col = (k: Exclude<keyof BomLine, 'major'>) => head.findIndex((x) => HEADERS[k].includes(x));
    const found = {
      partNumber: col('partNumber'),
      manufacturer: col('manufacturer'),
      description: col('description'),
      qty: col('qty'),
      unit: col('unit'),
      category: head.findIndex((x) => CATEGORY_HEADERS.includes(x)),
    };
    if (found.partNumber >= 0 && found.qty >= 0) {
      h = r;
      idx = found;
    }
  }
  if (h < 0) return { lines: [], errors: ['No header row with "Part Number" and "Qty" columns in the first 20 rows'] };
  const errors: string[] = [];
  const lines: BomLine[] = [];
  rows.slice(h + 1).forEach((row, i) => {
    const c = (row ?? []).map(cell);
    const pn = c[idx.partNumber] ?? '';
    if (!pn) return;
    const qty = Number((c[idx.qty] ?? '').replace(/,/g, ''));
    if (!Number.isFinite(qty) || qty < 0 || (c[idx.qty] ?? '') === '') {
      errors.push(`Row ${h + i + 2}: quantity "${c[idx.qty] ?? ''}" for ${pn} is not a number`);
      return;
    }
    const line: BomLine = {
      partNumber: pn.slice(0, 120),
      manufacturer: (idx.manufacturer >= 0 ? c[idx.manufacturer] ?? '' : '').slice(0, 120),
      description: (idx.description >= 0 ? c[idx.description] ?? '' : '').slice(0, 300),
      qty,
      ...(idx.unit >= 0 && c[idx.unit] ? { unit: c[idx.unit]!.slice(0, 20) } : {}),
    };
    const fromSheet = idx.category >= 0 ? majorFromCell(c[idx.category] ?? '') : undefined;
    line.major = fromSheet ?? isMajorPart(line);
    lines.push(line);
  });
  return { lines, errors, headerRow: h + 1 };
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
      ...(typeof l.major === 'boolean' ? { major: l.major } : {}),
    };
  });
}

/** Sum quantities of the same part (manufacturer + part number) across sections. */
export function aggregateBom(sections: BomSection[]): CombinedBomRow[] {
  const map = new Map<string, CombinedBomRow>();
  for (const s of sections) {
    const units = s.units ?? 1;
    if (units <= 0) continue;
    for (const l of s.lines) {
      const k = `${norm(l.manufacturer)}|${norm(l.partNumber)}`;
      const row = map.get(k) ?? { manufacturer: l.manufacturer, partNumber: l.partNumber, description: l.description, unit: l.unit ?? 'ea', qty: 0, major: false, usedIn: [] };
      // Lines saved before the major flag existed are classified by their description.
      row.major = row.major || (l.major ?? isMajorPart(l));
      const ext = l.qty * units;
      row.qty += ext;
      const u = row.usedIn.find((x) => x.src === s.src);
      if (u) {
        u.qty += ext;
        u.perUnit += l.qty;
      } else row.usedIn.push({ src: s.src, qty: ext, perUnit: l.qty, units });
      if (!row.description && l.description) row.description = l.description;
      map.set(k, row);
    }
  }
  return [...map.values()].sort((a, b) => a.manufacturer.localeCompare(b.manufacturer) || a.partNumber.localeCompare(b.partNumber));
}

const esc = (s: string) => s.replace(/\|/g, '/');
const usedInText = (u: CombinedBomRow['usedIn'][number]) => (u.units === 1 ? `${u.src} (${u.qty})` : `${u.src} (${u.perUnit} x ${u.units} = ${u.qty})`);

/** Markdown for the combined BOM page(s); rendered with renderTextDoc. */
export function bomMarkdown(rows: CombinedBomRow[], title = 'Combined bill of materials', sections: BomSection[] = []): string {
  const total = rows.reduce((n, r) => n + r.qty, 0);
  const counts = sections.filter((s) => (s.units ?? 1) !== 1 || s.unitName);
  const major = rows.filter((r) => r.major);
  const minor = rows.filter((r) => !r.major);
  const table = (list: CombinedBomRow[], start: number) => [
    '| # | Manufacturer | Part number | Description | Qty | Used in |',
    '| --- | --- | --- | --- | --- | --- |',
    ...list.map(
      (r, i) => `| ${start + i} | ${esc(r.manufacturer)} | **${esc(r.partNumber)}** | ${esc(r.description)} | ${r.qty} ${esc(r.unit)} | ${r.usedIn.map(usedInText).join(', ')} |`,
    ),
  ];
  const sum = (list: CombinedBomRow[]) => list.reduce((n, r) => n + r.qty, 0);
  return [
    `# ${title}`,
    `${rows.length} line items, ${total} units in total: ${major.length} major components (${sum(major)} units) and ${minor.length} materials and accessories (${sum(minor)} units). Quantities are summed across every engineering section in this proposal.`,
    ...(counts.length
      ? ['', '| Section | Units | Basis |', '| --- | --- | --- |', ...counts.map((s) => `| ${esc(s.title ?? s.src)} | ${s.units ?? 1} | ${esc(s.unitName ?? 'unit')} |`), '']
      : ['']),
    ...(major.length ? ['## Major components', '', ...table(major, 1), ''] : []),
    ...(minor.length ? ['## Materials and accessories', '', ...table(minor, major.length + 1)] : []),
  ].join('\n');
}

export function bomCsv(rows: CombinedBomRow[]): string {
  const q = (s: string | number) => `"${String(s).replace(/"/g, '""')}"`;
  return [
    ['Manufacturer', 'Part Number', 'Description', 'Qty', 'Unit', 'Used in'].map(q).join(','),
    ...rows.map((r) => [r.manufacturer, r.partNumber, r.description, r.qty, r.unit, r.usedIn.map(usedInText).join('; ')].map(q).join(',')),
  ].join('\n');
}

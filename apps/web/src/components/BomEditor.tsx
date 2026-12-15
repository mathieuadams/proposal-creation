import { useRef } from 'react';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { read, utils, writeFile } from 'xlsx';
import { parseBomCsv, parseBomRows, type BomLine, type BomSource } from '@proposal/shared';

export function downloadText(name: string, text: string, type = 'text/csv') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export interface BomImport {
  lines: BomLine[];
  errors: string[];
  source: { fileName: string; sheet?: string };
}

const HEADER = ['Part Number', 'Manufacturer', 'Description', 'Qty', 'Unit'];

/** Read a BOM from an Excel workbook (first sheet that has Part Number + Qty headers) or a CSV file. */
export async function readBomFile(file: File): Promise<BomImport> {
  if (/\.(csv|tsv|txt)$/i.test(file.name)) {
    const r = parseBomCsv(await file.text());
    return { ...r, source: { fileName: file.name } };
  }
  const wb = read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
  let firstError: string[] = [];
  for (const name of wb.SheetNames) {
    const rows = utils.sheet_to_json<unknown[]>(wb.Sheets[name]!, { header: 1, raw: true, blankrows: false, defval: '' });
    const r = parseBomRows(rows);
    if (r.lines.length) return { lines: r.lines, errors: r.errors, source: { fileName: file.name, sheet: name } };
    if (!firstError.length) firstError = r.errors;
  }
  return { lines: [], errors: firstError.length ? firstError : ['No sheet with a Part Number + Qty table was found'], source: { fileName: file.name } };
}

function downloadXlsx(fileName: string, lines: BomLine[]) {
  const ws = utils.aoa_to_sheet([HEADER, ...lines.map((l) => [l.partNumber, l.manufacturer, l.description, l.qty, l.unit ?? 'ea'])]);
  ws['!cols'] = [{ wch: 24 }, { wch: 22 }, { wch: 46 }, { wch: 8 }, { wch: 6 }];
  const wb = utils.book_new();
  utils.book_append_sheet(wb, ws, 'BOM');
  writeFile(wb, fileName);
}

/**
 * Bill of materials of one engineering section. Lines are never typed in: they come from an
 * imported Excel (or CSV) file, shown read-only with the file they came from.
 */
export function BomEditor({
  lines,
  source,
  onImport,
  readOnly,
  pending,
  fileName,
}: {
  lines: BomLine[];
  source?: BomSource | { fileName: string; sheet?: string };
  onImport: (r: BomImport) => void;
  readOnly?: boolean;
  /** True when an imported file is waiting to be saved with the section. */
  pending?: boolean;
  fileName: string;
}) {
  const file = useRef<HTMLInputElement>(null);
  const src = source as BomSource | undefined;
  return (
    <div className="bom">
      <div className="row between">
        <h3>
          Bill of materials <span className="muted">({lines.length})</span> {pending && <span className="badge warn">not saved</span>}
        </h3>
        <div className="row">
          <button className="icon" title="Download this BOM as Excel" disabled={!lines.length} onClick={() => downloadXlsx(fileName, lines)}>
            <Download size={16} />
          </button>
        </div>
      </div>
      {src?.fileName ? (
        <p className="muted xsmall bom-source">
          <FileSpreadsheet size={13} /> From <strong>{src.fileName}</strong>
          {src.sheet ? ` · sheet “${src.sheet}”` : ''}
          {src.importedBy ? ` · imported by ${src.importedBy}` : ''}
          {src.importedAt ? ` on ${new Date(src.importedAt).toLocaleDateString()}` : ''}
        </p>
      ) : (
        lines.length > 0 && <p className="muted xsmall">No source file recorded — re-import from Excel to record it.</p>
      )}
      <div className="table-scroll small-table">
        <table className="grid">
          <thead>
            <tr>
              <th>Part number</th>
              <th>Manufacturer</th>
              <th>Qty</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} title={l.description}>
                <td className="mono">{l.partNumber}</td>
                <td>{l.manufacturer}</td>
                <td>
                  {l.qty} {l.unit ?? ''}
                </td>
              </tr>
            ))}
            {!lines.length && (
              <tr>
                <td colSpan={3} className="muted small">
                  No parts yet. Import the BOM spreadsheet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!readOnly && (
        <div className="row between mt wrap">
          <button className="primary small" onClick={() => file.current?.click()}>
            <Upload size={14} /> Import from Excel
          </button>
          <button className="link small" onClick={() => downloadXlsx('BOM template.xlsx', [])}>
            Download blank Excel template
          </button>
          <input
            ref={file}
            type="file"
            accept=".xlsx,.xls,.xlsm,.csv,.tsv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) onImport(await readBomFile(f));
            }}
          />
        </div>
      )}
      {!readOnly && (
        <p className="muted xsmall">
          The sheet needs a header row with <strong>Part Number</strong> and <strong>Qty</strong> (Manufacturer, Description and Unit are optional). Title rows above the table are fine; the first matching sheet is used.
        </p>
      )}
    </div>
  );
}

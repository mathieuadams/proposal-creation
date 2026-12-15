import { useRef } from 'react';
import { Download, Plus, Upload, X } from 'lucide-react';
import { aggregateBom, bomCsv, type BomLine } from '@proposal/shared';

export function downloadText(name: string, text: string, type = 'text/csv') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Editable bill of materials for one engineering section. */
export function BomEditor({
  lines,
  onChange,
  onImport,
  onSave,
  readOnly,
  dirty,
  fileName,
}: {
  lines: BomLine[];
  onChange: (l: BomLine[]) => void;
  onImport: (csv: string) => void;
  onSave?: () => void;
  readOnly?: boolean;
  dirty?: boolean;
  fileName: string;
}) {
  const file = useRef<HTMLInputElement>(null);
  const set = (i: number, patch: Partial<BomLine>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="bom">
      <div className="row between">
        <h3>
          Bill of materials <span className="muted">({lines.length})</span> {dirty && <span className="badge warn">unsaved</span>}
        </h3>
        <div className="row">
          <button className="icon" title="Download CSV" onClick={() => downloadText(fileName, bomCsv(aggregateBom([{ src: 'section', lines }])))}>
            <Download size={16} />
          </button>
          {!readOnly && (
            <button className="icon" title="Import CSV (Part Number, Manufacturer, Description, Qty, Unit)" onClick={() => file.current?.click()}>
              <Upload size={16} />
            </button>
          )}
        </div>
        <input
          ref={file}
          type="file"
          accept=".csv,.tsv,.txt,text/csv"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) onImport(await f.text());
            e.target.value = '';
          }}
        />
      </div>
      <div className="bom-table">
        <div className="bom-row head xsmall muted">
          <span>Part number</span>
          <span>Manufacturer</span>
          <span>Qty</span>
          <span />
        </div>
        {lines.map((l, i) => (
          <div key={i} className="bom-row" title={l.description}>
            <input value={l.partNumber} disabled={readOnly} onChange={(e) => set(i, { partNumber: e.target.value })} />
            <input value={l.manufacturer} disabled={readOnly} onChange={(e) => set(i, { manufacturer: e.target.value })} />
            <input type="number" min={0} value={l.qty} disabled={readOnly} onChange={(e) => set(i, { qty: Number(e.target.value) })} />
            {!readOnly && (
              <button className="icon" onClick={() => onChange(lines.filter((_, j) => j !== i))} aria-label="Remove line">
                <X size={14} />
              </button>
            )}
          </div>
        ))}
        {!lines.length && <p className="muted small">No parts yet. Import a CSV with Part Number, Manufacturer, Description, Qty, Unit columns.</p>}
      </div>
      {!readOnly && (
        <div className="row between mt">
          <button className="small" onClick={() => onChange([...lines, { partNumber: '', manufacturer: '', description: '', qty: 1, unit: 'ea' }])}>
            <Plus size={14} /> Add part
          </button>
          {onSave && (
            <button className="primary small" disabled={!dirty} onClick={onSave}>
              Save BOM
            </button>
          )}
        </div>
      )}
      {!onSave && !readOnly && <p className="muted xsmall">The BOM is saved when you create the section.</p>}
    </div>
  );
}

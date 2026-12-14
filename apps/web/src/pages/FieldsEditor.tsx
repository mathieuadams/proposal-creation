import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, EyeOff, Plus } from 'lucide-react';
import { SECTION_LABELS, type FieldType, type IntakeField } from '@proposal/shared';
import { api } from '../api';
import { useSession } from '../App';
import { useToast } from '../ui';

const TYPES: { t: FieldType; label: string }[] = [
  { t: 'select', label: 'Drop-down' },
  { t: 'multiselect', label: 'Checkboxes (several)' },
  { t: 'text', label: 'Short text' },
  { t: 'textarea', label: 'Long text' },
  { t: 'number', label: 'Number' },
  { t: 'date', label: 'Date' },
];

type Row = IntakeField & { isNew?: boolean; optionsText?: string };

/** Edit the intake form questions: labels, drop-down options, required, hide, add new fields. */
export function FieldsEditor() {
  const { schema, me, reloadSchema } = useSession();
  const admin = me.role === 'Admin';
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    setRows(schema.fields.map((f) => ({ ...f, optionsText: (f.options ?? []).join('\n') })));
    setDirty(false);
  }, [schema]);

  const sections = useMemo(() => {
    const order = [...new Set([...Object.keys(SECTION_LABELS), ...rows.map((r) => r.section)])];
    return order.map((s) => ({ s, rows: rows.map((r, i) => ({ r, i })).filter((x) => x.r.section === s) }));
  }, [rows]);

  function set(i: number, patch: Partial<Row>) {
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
    setDirty(true);
  }

  function move(i: number, d: -1 | 1) {
    const j = i + d;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setRows(next);
    setDirty(true);
  }

  function add(section: string) {
    const key = `field${rows.length + 1}`;
    setRows([...rows, { section, key, label: 'New question', type: 'select', required: false, options: ['Yes', 'No'], optionsText: 'Yes\nNo', isNew: true }]);
    setOpen(String(rows.length));
    setDirty(true);
  }

  async function save() {
    setBusy(true);
    try {
      const fields: IntakeField[] = rows.map(({ isNew: _n, optionsText, ...f }) => ({
        ...f,
        ...(f.type === 'select' || f.type === 'multiselect'
          ? { options: (optionsText ?? '').split('\n').map((x) => x.trim()).filter(Boolean) }
          : { options: undefined }),
      }));
      const saved = await api.saveSchema(fields, schema.version);
      await reloadSchema();
      toast('ok', `Intake fields saved (v${saved.version}). The form and rule builder use them now.`);
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="row between sticky-bar">
        <span className="muted small">
          {rows.length} fields · version {schema.version}
          {dirty ? ' · unsaved changes' : ''}
        </span>
        {admin && (
          <button className="primary" disabled={!dirty || busy} onClick={() => void save()}>
            Save fields
          </button>
        )}
      </div>
      {sections.map(({ s, rows: list }) => (
        <div key={s} className="card">
          <div className="row between">
            <h3>{SECTION_LABELS[s] ?? s}</h3>
            {admin && (
              <button className="small" onClick={() => add(s)}>
                <Plus size={14} /> Add field
              </button>
            )}
          </div>
          <div className="field-rows">
            {list.map(({ r, i }) => {
              const isOpen = open === String(i);
              const hasOptions = r.type === 'select' || r.type === 'multiselect';
              return (
                <div key={`${r.key}-${i}`} className={`field-row ${r.hidden ? 'hidden-field' : ''} ${isOpen ? 'open' : ''}`}>
                  <div className="field-line" onClick={() => setOpen(isOpen ? null : String(i))}>
                    <div className="grow">
                      <strong>{r.label}</strong>
                      {r.required && <span className="req">*</span>}
                      {r.hidden && (
                        <span className="badge">
                          <EyeOff size={11} /> hidden
                        </span>
                      )}
                      <div className="muted xsmall mono">
                        {r.key} · {TYPES.find((t) => t.t === r.type)?.label}
                        {hasOptions ? ` · ${(r.optionsText ?? '').split('\n').filter((x) => x.trim()).length} options` : ''}
                      </div>
                    </div>
                    {admin && (
                      <div className="row" onClick={(e) => e.stopPropagation()}>
                        <button className="icon" onClick={() => move(i, -1)} aria-label="Move up">
                          <ArrowUp size={14} />
                        </button>
                        <button className="icon" onClick={() => move(i, 1)} aria-label="Move down">
                          <ArrowDown size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                  {isOpen && (
                    <div className="fields">
                      <div className="field wide">
                        <label>Question shown on the form</label>
                        <input value={r.label} disabled={!admin} onChange={(e) => set(i, { label: e.target.value })} />
                      </div>
                      <div className="field">
                        <label>Key (used by rules{r.isNew ? '' : '; cannot change'})</label>
                        <input value={r.key} disabled={!admin || !r.isNew} onChange={(e) => set(i, { key: e.target.value.replace(/[^a-zA-Z0-9]/g, '') })} />
                      </div>
                      <div className="field">
                        <label>Answer type</label>
                        <select value={r.type} disabled={!admin} onChange={(e) => set(i, { type: e.target.value as FieldType })}>
                          {TYPES.map((t) => (
                            <option key={t.t} value={t.t}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label>Section</label>
                        <select value={r.section} disabled={!admin} onChange={(e) => set(i, { section: e.target.value })}>
                          {Object.entries(SECTION_LABELS).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label className="check">
                          <input type="checkbox" checked={r.required} disabled={!admin} onChange={(e) => set(i, { required: e.target.checked })} /> Required
                        </label>
                        <label className="check">
                          <input type="checkbox" checked={Boolean(r.hidden)} disabled={!admin} onChange={(e) => set(i, { hidden: e.target.checked })} /> Hide from the form
                        </label>
                      </div>
                      {hasOptions && (
                        <div className="field wide">
                          <label>Drop-down options (one per line). Renaming an option does not update rules that use the old text.</label>
                          <textarea rows={Math.max(3, (r.optionsText ?? '').split('\n').length + 1)} value={r.optionsText ?? ''} disabled={!admin} onChange={(e) => set(i, { optionsText: e.target.value })} />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

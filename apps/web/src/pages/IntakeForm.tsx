import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SECTION_LABELS, validateIntake, type IntakeAnswers, type IntakeField } from '@proposal/shared';
import { api } from '../api';
import { useSession } from '../App';
import type { ProposalCtx } from './ProposalPage';

const AUTOSAVE_MS = 10_000;

export function IntakeForm({ ctx }: { ctx: ProposalCtx }) {
  const { schema } = useSession();
  const nav = useNavigate();
  const [draft, setDraft] = useState<IntakeAnswers>(ctx.answers);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({ header: true, general: true, project: false, scadaFunctions: false });
  const lockRef = useRef(ctx.proposal.lockVersion);
  lockRef.current = ctx.proposal.lockVersion;
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => setDraft(ctx.answers), [ctx.answers]);

  const sections = useMemo(() => {
    const m = new Map<string, IntakeField[]>();
    for (const f of schema.fields) m.set(f.section, [...(m.get(f.section) ?? []), f]);
    return [...m.entries()];
  }, [schema]);

  const errors = useMemo(() => validateIntake(draft, { requireAll: true, schema }), [draft, schema]);
  const errorFor = (k: string) => errors.find((e) => e.key === k)?.message;
  const missingRequired = errors.length;

  async function save(): Promise<boolean> {
    if (!ctx.canEdit) return false;
    const hardErrors = validateIntake(draftRef.current, { schema });
    if (hardErrors.length) return false;
    setSaving(true);
    try {
      const r = await api.saveIntake(ctx.proposal.proposalId, draftRef.current, lockRef.current);
      ctx.setProposal(r.proposal);
      ctx.setAnswers(r.answers);
      setDirty(false);
      setSavedAt(new Date().toLocaleTimeString());
      return true;
    } catch (e) {
      ctx.handleError(e);
      return false;
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => void save(), AUTOSAVE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, dirty]);

  function set(key: string, value: IntakeAnswers[string]) {
    setDraft((d) => ({ ...d, [key]: value }));
    setDirty(true);
  }

  return (
    <div className="intake">
      <div className="toolbar sticky">
        <span className="muted">
          {saving ? 'Saving…' : dirty ? 'Unsaved changes' : savedAt ? `Saved ${savedAt}` : 'All changes saved'} ·{' '}
          {missingRequired ? `${missingRequired} required field(s) to complete` : 'All required fields complete'}
        </span>
        <div className="row">
          <button onClick={() => void save()} disabled={!ctx.canEdit || saving || !dirty}>
            Save
          </button>
          <button
            className="primary"
            disabled={!ctx.canEdit || saving}
            onClick={async () => {
              if (!dirty || (await save())) nav('../assembly');
            }}
          >
            Select templates →
          </button>
        </div>
      </div>
      {sections.map(([section, fields]) => {
        const sectionErrors = fields.filter((f) => errorFor(f.key)).length;
        return (
          <fieldset key={section} className="card">
            <legend onClick={() => setOpen((o) => ({ ...o, [section]: !o[section] }))}>
              {open[section] ? '▾' : '▸'} {SECTION_LABELS[section] ?? section}
              {sectionErrors > 0 && <span className="badge warn">{sectionErrors}</span>}
            </legend>
            {open[section] && (
              <div className="fields">
                {fields.map((f) => (
                  <Field key={f.key} field={f} value={draft[f.key]} error={errorFor(f.key)} disabled={!ctx.canEdit} onChange={(v) => set(f.key, v)} onBlur={() => dirty && void save()} />
                ))}
              </div>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}

function Field({
  field: f,
  value,
  error,
  disabled,
  onChange,
  onBlur,
}: {
  field: IntakeField;
  value: IntakeAnswers[string];
  error?: string;
  disabled: boolean;
  onChange: (v: IntakeAnswers[string]) => void;
  onBlur: () => void;
}) {
  const id = `f-${f.key}`;
  let input: JSX.Element;
  if (f.type === 'select') {
    input = (
      <select id={id} value={String(value ?? '')} disabled={disabled} onChange={(e) => onChange(e.target.value || null)} onBlur={onBlur}>
        <option value="">—</option>
        {f.options?.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    );
  } else if (f.type === 'multiselect') {
    const arr = Array.isArray(value) ? value : [];
    input = (
      <div className="checks" onBlur={onBlur}>
        {f.options?.map((o) => (
          <label key={o}>
            <input
              type="checkbox"
              disabled={disabled}
              checked={arr.includes(o)}
              onChange={(e) => onChange(e.target.checked ? [...arr, o] : arr.filter((x) => x !== o))}
            />
            {o}
          </label>
        ))}
      </div>
    );
  } else if (f.type === 'textarea') {
    input = <textarea id={id} rows={4} value={String(value ?? '')} disabled={disabled} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} />;
  } else {
    input = (
      <input
        id={id}
        type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
        min={f.type === 'number' ? 0 : undefined}
        value={value === null || value === undefined ? '' : String(value)}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
      />
    );
  }
  return (
    <div className={`field ${f.type === 'textarea' || f.type === 'multiselect' ? 'wide' : ''}`}>
      <label htmlFor={id}>
        {f.label}
        {f.required && <span className="req">*</span>}
      </label>
      {input}
      {error && value !== undefined && value !== '' && value !== null && <div className="field-error">{error}</div>}
    </div>
  );
}

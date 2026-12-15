import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  SECTION_LABELS,
  sectionVisible,
  evaluate,
  normaliseIntake,
  parseInclude,
  selectSections,
  validateIntake,
  type Condition,
  type IntakeAnswers,
  type IntakeField,
  type ProposalTemplate,
  type TemplateMeta,
} from '@proposal/shared';
import { api } from '../api';
import { useSession } from '../App';
import type { ProposalCtx } from './ProposalPage';

const AUTOSAVE_MS = 1_500;

export function IntakeForm({ ctx }: { ctx: ProposalCtx }) {
  const { schema } = useSession();
  const nav = useNavigate();
  const [draft, setDraft] = useState<IntakeAnswers>(ctx.answers);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({ header: true, general: true });
  const lockRef = useRef(ctx.proposal.lockVersion);
  lockRef.current = ctx.proposal.lockVersion;
  const draftRef = useRef(draft);
  draftRef.current = draft;

  // Answers coming back from our own save must not overwrite clicks made while the save was in flight;
  // only a reload (e.g. after a conflict) replaces the draft.
  const ownAnswers = useRef<IntakeAnswers | null>(null);
  const savingRef = useRef(false);
  useEffect(() => {
    if (ctx.answers === ownAnswers.current) return;
    setDraft(ctx.answers);
    setDirty(false);
  }, [ctx.answers]);

  const sections = useMemo(() => {
    const m = new Map<string, IntakeField[]>();
    for (const f of schema.fields.filter((x) => !x.hidden)) m.set(f.section, [...(m.get(f.section) ?? []), f]);
    const order = Object.keys(SECTION_LABELS);
    const rank = (s: string) => (order.indexOf(s) < 0 ? order.length : order.indexOf(s));
    return [...m.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
  }, [schema]);

  const errors = useMemo(() => validateIntake(draft, { requireAll: true, schema }), [draft, schema]);
  const errorFor = (k: string) => errors.find((e) => e.key === k)?.message;
  const missingRequired = errors.length;

  async function save(): Promise<boolean> {
    if (!ctx.canEdit || savingRef.current) return false;
    const sent = draftRef.current;
    const hardErrors = validateIntake(sent, { schema });
    if (hardErrors.length) return false;
    savingRef.current = true;
    setSaving(true);
    try {
      const r = await api.saveIntake(ctx.proposal.proposalId, sent, lockRef.current);
      lockRef.current = r.proposal.lockVersion;
      ownAnswers.current = r.answers;
      ctx.setProposal(r.proposal);
      ctx.setAnswers(r.answers);
      // Still dirty if the user changed something while this save was running; the next autosave sends it.
      if (draftRef.current === sent) setDirty(false);
      setSavedAt(new Date().toLocaleTimeString());
      return true;
    } catch (e) {
      ctx.handleError(e);
      return false;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  useEffect(() => {
    if (!dirty || saving) return;
    const t = setTimeout(() => void save(), AUTOSAVE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, dirty, saving]);

  function set(key: string, value: IntakeAnswers[string]) {
    setDraft((d) => ({ ...d, [key]: value }));
    setDirty(true);
  }

  return (
    <div className="intake-layout">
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
            Build pages →
          </button>
        </div>
      </div>
      {sections.map(([section, fields]) => {
        const sectionErrors = fields.filter((f) => errorFor(f.key)).length;
        if (!sectionVisible(section, draft)) {
          return (
            <div key={section} className="section-off muted small">
              {SECTION_LABELS[section] ?? section} — not needed for a {String(draft.siteType)} site
            </div>
          );
        }
        return (
          <fieldset key={section} className="card">
            <legend onClick={() => setOpen((o) => ({ ...o, [section]: !o[section] }))}>
              {open[section] ? '▾' : '▸'} {SECTION_LABELS[section] ?? section}
              {sectionErrors > 0 && <span className="badge warn">{sectionErrors}</span>}
            </legend>
            {open[section] && (
              <div className="fields">
                {fields.map((f) => (
                  <Field key={f.key} field={f} value={draft[f.key]} error={errorFor(f.key)} disabled={!ctx.canEdit} onChange={(v) => set(f.key, v)} />
                ))}
              </div>
            )}
          </fieldset>
        );
      })}
    </div>
    <FormMapping answers={draft} templateSetId={ctx.proposal.templateSetId} />
    </div>
  );
}

const OP_LABEL: Record<string, string> = { eq: '=', neq: '≠', in: 'is one of', gt: '>', gte: '≥', lt: '<', lte: '≤', filled: 'is filled', empty: 'is empty' };

export function describeConditions(conditions: Condition[] | undefined, match: string | undefined, labelOf: (k: string) => string): string {
  if (match === 'always' || !conditions?.length) return 'Always';
  const parts = conditions.map((c) => {
    const v = Array.isArray(c.value) ? c.value.join(', ') : c.value ?? '';
    return `${labelOf(c.field)} ${OP_LABEL[c.op] ?? c.op}${c.op === 'filled' || c.op === 'empty' ? '' : ` ${String(v)}`}`;
  });
  return parts.join(match === 'any' ? ' OR ' : ' AND ');
}

/** Live view of which templates and pages the current answers select. */
function FormMapping({ answers, templateSetId }: { answers: IntakeAnswers; templateSetId: string }) {
  const { schema } = useSession();
  const [set, setSet] = useState<ProposalTemplate | null>(null);
  const [templates, setTemplates] = useState<TemplateMeta[]>([]);
  useEffect(() => {
    void api.proposalTemplate(templateSetId || 'SCADA-PV').then((r) => setSet(r.template)).catch(() => undefined);
    void api.templates().then((r) => setTemplates(r.items)).catch(() => undefined);
  }, [templateSetId]);
  const labelOf = (k: string) => schema.fields.find((f) => f.key === k)?.label ?? k;
  const data = useMemo(() => normaliseIntake(answers, schema), [answers, schema]);
  const result = useMemo(() => (set ? selectSections(data, set.ruleSet, templates) : null), [data, set, templates]);
  if (!set || !result) return <aside className="panel mapping">Loading mapping…</aside>;
  const tpl = new Map(templates.map((t) => [t.templateId, t]));
  const pages = result.sections.reduce((n, s) => n + (s.pages?.length ?? tpl.get(s.templateId)?.pageCount ?? 0), 0);
  return (
    <aside className="panel mapping">
      <h3>What this form selects</h3>
      <div className="muted small">
        Proposal template: <strong>{set.name}</strong> · {result.sections.length} sections · {pages} pages
      </div>
      <ul className="rules-live">
        {set.ruleSet.rules.map((rule) => {
          let on = false;
          try {
            on = Boolean(evaluate(rule.when, data));
          } catch {
            on = false;
          }
          return (
            <li key={rule.id} className={on ? 'on' : 'off'}>
              <div className="small">
                <strong>{on ? '✓' : '○'} {rule.description || rule.id}</strong>
              </div>
              <div className="muted small">When: {describeConditions(rule.conditions, rule.match, labelOf)}</div>
              <div className="small">
                Adds:{' '}
                {rule.include
                  .map((inc) => {
                    const { templateId, pages: pg } = parseInclude(inc);
                    const exists = tpl.has(templateId);
                    return `${templateId}${pg ? ` (p. ${inc.split(':')[1]})` : ''}${exists ? '' : ' — not in library'}`;
                  })
                  .join(', ')}
              </div>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

function Field({
  field: f,
  value,
  error,
  disabled,
  onChange,
}: {
  field: IntakeField;
  value: IntakeAnswers[string];
  error?: string;
  disabled: boolean;
  onChange: (v: IntakeAnswers[string]) => void;
}) {
  const id = `f-${f.key}`;
  let input: JSX.Element;
  if (f.type === 'select') {
    input = (
      <select id={id} value={String(value ?? '')} disabled={disabled} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">—</option>
        {f.options?.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    );
  } else if (f.type === 'multiselect') {
    const arr = Array.isArray(value) ? value : [];
    input = (
      <div className="checks">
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
    input = <textarea id={id} rows={4} value={String(value ?? '')} disabled={disabled} onChange={(e) => onChange(e.target.value)} />;
  } else {
    input = (
      <input
        id={id}
        type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'}
        min={f.type === 'number' ? 0 : undefined}
        value={value === null || value === undefined ? '' : String(value)}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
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

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { parseInclude, type ProposalTemplate, type SelectionRule, type TemplateMeta } from '@proposal/shared';
import { api } from '../api';
import { useSession } from '../App';
import { ConditionEditor } from '../components/ConditionEditor';

/** Proposal templates: each is a named set of rules mapping intake answers to template pages. */
export function ProposalTemplatesPage() {
  const { me } = useSession();
  const admin = me.role === 'Admin';
  const [sets, setSets] = useState<ProposalTemplate[]>([]);
  const [current, setCurrent] = useState<ProposalTemplate | null>(null);
  const [rules, setRules] = useState<SelectionRule[]>([]);
  const [templates, setTemplates] = useState<TemplateMeta[]>([]);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ error?: string; ok?: string } | null>(null);
  const [form, setForm] = useState({ templateSetId: '', name: '', copyFrom: '' });

  async function load(select?: string) {
    const r = await api.proposalTemplates();
    setSets(r.items);
    const pick = r.items.find((t) => t.templateSetId === (select ?? current?.templateSetId)) ?? r.items[0] ?? null;
    setCurrent(pick);
    setRules(pick?.ruleSet.rules ?? []);
    setDirty(false);
  }

  useEffect(() => {
    void load().catch((e: Error) => setMsg({ error: e.message }));
    void api.templates().then((r) => setTemplates(r.items));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function setRule(i: number, r: Partial<SelectionRule>) {
    setRules(rules.map((x, j) => (j === i ? { ...x, ...r } : x)));
    setDirty(true);
  }

  async function save() {
    if (!current) return;
    try {
      const cleaned = rules.map((x) => ({ ...x, include: x.include.map((v) => v.trim()).filter(Boolean) }));
      const r = await api.updateProposalTemplate(current.templateSetId, { rules: cleaned, name: current.name, description: current.description, expectedUpdatedAt: current.updatedAt });
      setMsg({ ok: `Saved ${r.template.name} (rules v${r.template.ruleSet.version}). New selections use it right away.` });
      await load(r.template.templateSetId);
    } catch (e) {
      setMsg({ error: (e as Error).message });
    }
  }

  async function create() {
    try {
      const r = await api.createProposalTemplate({ templateSetId: form.templateSetId.toUpperCase(), name: form.name, copyFrom: form.copyFrom || undefined });
      setForm({ templateSetId: '', name: '', copyFrom: '' });
      await load(r.template.templateSetId);
    } catch (e) {
      setMsg({ error: (e as Error).message });
    }
  }

  const known = new Set(templates.map((t) => t.templateId));

  return (
    <div className="ptemplates">
      <section className="panel">
        <h2>Rule sets</h2>
        <p className="muted small">Each rule set maps intake answers to template pages. A proposal uses one rule set; you can switch it on the proposal page.</p>
        <ul className="set-list">
          {sets.map((t) => (
            <li key={t.templateSetId} className={t.templateSetId === current?.templateSetId ? 'active' : ''}>
              <button
                className="link"
                onClick={() => {
                  if (dirty && !confirm('Discard unsaved rule changes?')) return;
                  setCurrent(t);
                  setRules(t.ruleSet.rules);
                  setDirty(false);
                }}
              >
                {t.name}
              </button>
              <div className="muted small">
                {t.templateSetId} · {t.ruleSet.rules.length} rules
              </div>
            </li>
          ))}
        </ul>
        {admin && (
          <div className="card">
            <h3>New rule set</h3>
            <div className="fields">
              <div className="field">
                <label>ID (e.g. SCADA-BESS)</label>
                <input value={form.templateSetId} onChange={(e) => setForm({ ...form, templateSetId: e.target.value })} />
              </div>
              <div className="field">
                <label>Name</label>
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div className="field">
                <label>Copy rules from</label>
                <select value={form.copyFrom} onChange={(e) => setForm({ ...form, copyFrom: e.target.value })}>
                  <option value="">Start empty</option>
                  {sets.map((t) => (
                    <option key={t.templateSetId} value={t.templateSetId}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <button className="primary" disabled={!form.templateSetId || !form.name} onClick={() => void create()}>
              Create
            </button>
          </div>
        )}
      </section>

      <section className="panel">
        {current && (
          <>
            <div className="toolbar">
              <div>
                <h3>{current.name}</h3>
                <div className="muted small">
                  Last saved {new Date(current.updatedAt).toLocaleString()} by {current.updatedBy}
                </div>
              </div>
              {admin && (
                <div className="row">
                  <button
                    onClick={() => {
                      setRules([...rules, { id: `R-${rules.length + 1}`, description: '', match: 'all', conditions: [], when: true, include: [] }]);
                      setDirty(true);
                    }}
                  >
                    + rule
                  </button>
                  <button className="primary" disabled={!dirty} onClick={() => void save()}>
                    Save rules
                  </button>
                </div>
              )}
            </div>
            {msg?.error && <div className="error">{msg.error}</div>}
            {msg?.ok && <div className="muted">{msg.ok}</div>}
            {rules.map((r, i) => (
              <div key={i} className="card rule">
                <div className="row wrap">
                  <input className="rule-id" value={r.id} disabled={!admin} onChange={(e) => setRule(i, { id: e.target.value })} />
                  <input className="grow" placeholder="What this rule is for" value={r.description} disabled={!admin} onChange={(e) => setRule(i, { description: e.target.value })} />
                  <select value={r.match ?? 'all'} disabled={!admin} onChange={(e) => setRule(i, { match: e.target.value as SelectionRule['match'] })}>
                    <option value="always">Always</option>
                    <option value="all">When ALL conditions match</option>
                    <option value="any">When ANY condition matches</option>
                  </select>
                  {admin && (
                    <button
                      className="link small"
                      onClick={() => {
                        setRules(rules.filter((_, j) => j !== i));
                        setDirty(true);
                      }}
                    >
                      delete rule
                    </button>
                  )}
                </div>
                {r.match !== 'always' && (
                  <ConditionEditor value={r.conditions ?? []} disabled={!admin} onChange={(c) => setRule(i, { conditions: c })} />
                )}
                <div className="field">
                  <label>Adds these templates (one per line; add pages with “:”, e.g. SDD-07-ARCH:1-3)</label>
                  <textarea
                    rows={Math.max(2, r.include.length)}
                    disabled={!admin}
                    value={r.include.join('\n')}
                    onChange={(e) => setRule(i, { include: e.target.value.split('\n') })}
                  />
                  <div className="small">
                    {r.include.filter((x) => x.trim()).map((inc) => {
                      let id = inc;
                      try {
                        id = parseInclude(inc).templateId;
                      } catch {
                        return (
                          <span key={inc} className="badge warn">
                            bad page list: {inc}
                          </span>
                        );
                      }
                      return known.has(id) ? (
                        <Link key={inc} className="badge link-badge" to={`/sections/${id}`} title="Open this section" onClick={(e) => dirty && !confirm('Leave without saving your rule changes?') && e.preventDefault()}>
                          {id} ↗
                        </Link>
                      ) : (
                        <Link
                          key={inc}
                          className="badge warn link-badge"
                          to={`/sections/new?id=${encodeURIComponent(id)}&title=${encodeURIComponent(r.description || id)}&returnTo=/rules`}
                          title="Create this section now"
                          onClick={(e) => dirty && !confirm('Leave without saving your rule changes?') && e.preventDefault()}
                        >
                          {id} not in library — create it
                        </Link>
                      );
                    })}
                  </div>
                </div>
              </div>
            ))}
          </>
        )}
      </section>
    </div>
  );
}

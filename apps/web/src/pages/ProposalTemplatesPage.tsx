import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronRight, ExternalLink, Plus, Search, X } from 'lucide-react';
import {
  descendantIds,
  flatGroups,
  groupPath,
  LIBRARY_CATEGORIES,
  libraryCategory,
  ruleCategory,
  TEMPLATE_ID_RE,
  type LibraryCategory,
  type ProposalTemplate,
  type SectionGroup,
  type SelectionRule,
  type TemplateMeta,
} from '@proposal/shared';
import { api } from '../api';
import { useSession } from '../App';
import { ConditionEditor } from '../components/ConditionEditor';
import { Modal, useToast } from '../ui';

const splitInclude = (inc: string) => {
  const i = inc.indexOf(':');
  return i < 0 ? { id: inc.trim(), pages: '' } : { id: inc.slice(0, i).trim(), pages: inc.slice(i + 1).trim() };
};
const joinInclude = (id: string, pages: string) => (pages.trim() ? `${id}:${pages.trim()}` : id);

/** Rule sets: rules filed by library category; each rule adds subsections picked from the library. */
export function ProposalTemplatesPage() {
  const { me } = useSession();
  const admin = me.role === 'Admin';
  const toast = useToast();
  const [sets, setSets] = useState<ProposalTemplate[]>([]);
  const [current, setCurrent] = useState<ProposalTemplate | null>(null);
  const [rules, setRules] = useState<SelectionRule[]>([]);
  const [templates, setTemplates] = useState<TemplateMeta[]>([]);
  const [groups, setGroups] = useState<SectionGroup[]>([]);
  const [categories, setCategories] = useState<string[]>([...LIBRARY_CATEGORIES]);
  const [dirty, setDirty] = useState(false);
  const [cat, setCat] = useState<LibraryCategory | ''>('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [newSet, setNewSet] = useState<{ templateSetId: string; name: string; copyFrom: string } | null>(null);

  async function load(select?: string) {
    const r = await api.proposalTemplates();
    setSets(r.items);
    const pick = r.items.find((t) => t.templateSetId === (select ?? current?.templateSetId)) ?? r.items[0] ?? null;
    setCurrent(pick);
    setRules(pick?.ruleSet.rules ?? []);
    setDirty(false);
  }

  useEffect(() => {
    void load().catch((e: Error) => toast('error', e.message));
    void api.templates().then((r) => setTemplates(r.items));
    void api.groups().then((r) => {
      setGroups(r.items);
      setCategories(r.categories);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const byId = useMemo(() => new Map(templates.map((t) => [t.templateId, t])), [templates]);
  const catOf = (r: SelectionRule) => ruleCategory(r, byId, categories);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rules) m.set(ruleCategory(r, byId, categories), (m.get(ruleCategory(r, byId, categories)) ?? 0) + 1);
    return m;
  }, [rules, byId, categories]);

  function setRule(i: number, r: Partial<SelectionRule>) {
    setRules(rules.map((x, j) => (j === i ? { ...x, ...r } : x)));
    setDirty(true);
  }

  async function save(next = rules): Promise<boolean> {
    if (!current) return false;
    try {
      const cleaned = next.map((x) => ({ ...x, include: x.include.map((v) => v.trim()).filter(Boolean) }));
      const r = await api.updateProposalTemplate(current.templateSetId, { rules: cleaned, name: current.name, description: current.description, expectedUpdatedAt: current.updatedAt });
      toast('ok', `Saved ${r.template.name} (rules v${r.template.ruleSet.version})`);
      await load(r.template.templateSetId);
      return true;
    } catch (e) {
      toast('error', (e as Error).message);
      return false;
    }
  }

  async function createSet() {
    if (!newSet) return;
    try {
      const r = await api.createProposalTemplate({ templateSetId: newSet.templateSetId.toUpperCase(), name: newSet.name, copyFrom: newSet.copyFrom || undefined });
      setNewSet(null);
      await load(r.template.templateSetId);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  }

  function addRule() {
    const used = new Set(rules.map((r) => r.id));
    let n = rules.length + 1;
    while (used.has(`R-${n}`)) n++;
    const c = cat || categories[0]!;
    setRules([...rules, { id: `R-${n}`, description: '', category: c, match: 'all', conditions: [], when: true, include: [] }]);
    setOpen(new Set(open).add(rules.length));
    setDirty(true);
  }

  const shown = rules
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => (!cat || catOf(r) === cat) && `${r.id} ${r.description} ${r.include.join(' ')}`.toLowerCase().includes(q.toLowerCase()));

  const toggle = (i: number) => setOpen((s) => (s.has(i) ? (s.delete(i), new Set(s)) : new Set(s).add(i)));

  return (
    <div>
      <div className="toolbar">
        <div className="row wrap">
          <label className="small">
            Rule set{' '}
            <select
              value={current?.templateSetId ?? ''}
              onChange={(e) => {
                if (dirty && !confirm('Discard unsaved rule changes?')) return;
                const t = sets.find((x) => x.templateSetId === e.target.value) ?? null;
                setCurrent(t);
                setRules(t?.ruleSet.rules ?? []);
                setOpen(new Set());
                setDirty(false);
              }}
            >
              {sets.map((t) => (
                <option key={t.templateSetId} value={t.templateSetId}>
                  {t.name} ({t.ruleSet.rules.length} rules)
                </option>
              ))}
            </select>
          </label>
          {admin && (
            <button className="small" onClick={() => setNewSet({ templateSetId: '', name: '', copyFrom: '' })}>
              <Plus size={14} /> New rule set
            </button>
          )}
          {current && (
            <span className="muted small">
              Last saved {new Date(current.updatedAt).toLocaleString()} by {current.updatedBy}
            </span>
          )}
        </div>
        {admin && current && (
          <div className="row">
            <button onClick={addRule}>
              <Plus size={14} /> Rule{cat ? ` in ${cat}` : ''}
            </button>
            <button className="primary" disabled={!dirty} onClick={() => void save()}>
              Save rules
            </button>
          </div>
        )}
      </div>

      <div className="rule-layout">
        <nav className="rule-cats card">
          <button className={cat === '' ? 'on' : ''} onClick={() => setCat('')}>
            All rules <span className="muted small">{rules.length}</span>
          </button>
          {categories.map((c) => (
            <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>
              {c} <span className="muted small">{counts.get(c) ?? 0}</span>
            </button>
          ))}
        </nav>

        <div>
          <div className="filters">
            <div className="search">
              <Search size={16} />
              <input placeholder="Search rules or section ids" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <button className="small" onClick={() => setOpen(new Set(shown.map((x) => x.i)))}>
              Expand all
            </button>
            <button className="small" onClick={() => setOpen(new Set())}>
              Collapse all
            </button>
          </div>
          {!shown.length && <div className="empty">No rules here yet{admin ? ' — add one with “+ Rule”.' : '.'}</div>}
          {shown.map(({ r, i }) => (
            <div key={i} className="card rule">
              <div className="rule-row" onClick={() => toggle(i)}>
                {open.has(i) ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                <span className="mono small">{r.id}</span>
                <span className="grow">{r.description || <span className="muted">No description</span>}</span>
                <span className="muted xsmall">
                  {r.match === 'always' ? 'Always' : `${r.conditions?.length ?? 0} condition${r.conditions?.length === 1 ? '' : 's'}`} · {r.include.length} section{r.include.length === 1 ? '' : 's'}
                </span>
                {!cat && <span className="badge">{catOf(r)}</span>}
              </div>
              {open.has(i) && (
                <RuleBody
                  rule={r}
                  admin={admin}
                  category={catOf(r)}
                  templates={templates}
                  byId={byId}
                  groups={groups}
                  categories={categories}
                  dirty={dirty}
                  onChange={(x) => setRule(i, x)}
                  onDelete={() => {
                    if (!confirm(`Delete rule ${r.id}?`)) return;
                    setRules(rules.filter((_, j) => j !== i));
                    setOpen(new Set());
                    setDirty(true);
                  }}
                  onSaveWith={(x) => save(rules.map((y, j) => (j === i ? { ...y, ...x } : y)))}
                />
              )}
            </div>
          ))}
        </div>
      </div>

      {newSet && (
        <Modal title="New rule set" onClose={() => setNewSet(null)}>
          <div className="fields one">
            <div className="field">
              <label>ID (e.g. SCADA-BESS)</label>
              <input autoFocus value={newSet.templateSetId} onChange={(e) => setNewSet({ ...newSet, templateSetId: e.target.value.toUpperCase() })} />
            </div>
            <div className="field">
              <label>Name</label>
              <input value={newSet.name} onChange={(e) => setNewSet({ ...newSet, name: e.target.value })} />
            </div>
            <div className="field">
              <label>Copy rules from</label>
              <select value={newSet.copyFrom} onChange={(e) => setNewSet({ ...newSet, copyFrom: e.target.value })}>
                <option value="">Start empty</option>
                {sets.map((t) => (
                  <option key={t.templateSetId} value={t.templateSetId}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="row end">
            <button onClick={() => setNewSet(null)}>Cancel</button>
            <button className="primary" disabled={!newSet.templateSetId || !newSet.name} onClick={() => void createSet()}>
              Create
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function RuleBody({
  rule: r,
  admin,
  category,
  templates,
  byId,
  groups,
  categories,
  dirty,
  onChange,
  onDelete,
  onSaveWith,
}: {
  rule: SelectionRule;
  admin: boolean;
  category: LibraryCategory;
  templates: TemplateMeta[];
  byId: Map<string, TemplateMeta>;
  groups: SectionGroup[];
  categories: string[];
  dirty: boolean;
  onChange: (r: Partial<SelectionRule>) => void;
  onDelete: () => void;
  onSaveWith: (r: Partial<SelectionRule>) => Promise<boolean>;
}) {
  const nav = useNavigate();
  const [mode, setMode] = useState<'library' | 'new'>('library');
  const [pickCat, setPickCat] = useState<LibraryCategory>(category);
  const [pickGroup, setPickGroup] = useState('');
  const [pickId, setPickId] = useState('');
  const [pickPages, setPickPages] = useState('');
  const [fresh, setFresh] = useState({ id: '', title: '', groupId: '' });

  const catGroups = flatGroups(groups, pickCat);
  const inPick = pickGroup && pickGroup !== '-' ? descendantIds(groups, pickGroup) : null;
  const subs = templates
    .filter(
      (t) =>
        libraryCategory(t.category, categories) === pickCat &&
        (pickGroup === '' ? true : pickGroup === '-' ? !t.groupId || !groups.some((g) => g.groupId === t.groupId) : !!t.groupId && inPick!.has(t.groupId)),
    )
    .map((t) => ({ t, path: groupPath(groups, t.groupId) }))
    .sort((a, b) => a.path.localeCompare(b.path) || a.t.title.localeCompare(b.t.title));
  const ids = r.include.map((x) => splitInclude(x).id);
  const groupName = (t?: TemplateMeta) => groupPath(groups, t?.groupId);

  function add(id: string, pages: string) {
    if (ids.includes(id)) return;
    onChange({ include: [...r.include, joinInclude(id, pages)] });
    setPickId('');
    setPickPages('');
  }

  async function createNew() {
    const id = fresh.id.trim().toUpperCase();
    if (!TEMPLATE_ID_RE.test(id)) return alert('Use uppercase letters, digits and dashes, e.g. SDD-14-ALBEDO');
    if (byId.has(id)) return alert(`${id} already exists — pick it from the library`);
    const include = ids.includes(id) ? r.include : [...r.include, id];
    // The rule is saved first so it is not lost while the section is being created.
    if (!(await onSaveWith({ include }))) return;
    const g = groups.find((x) => x.groupId === fresh.groupId);
    nav(`/sections/new?${new URLSearchParams({ id, title: fresh.title || r.description || id, category: g?.category ?? pickCat, ...(g ? { group: g.groupId } : {}), returnTo: '/rules' })}`);
  }

  return (
    <div className="rule-body">
      <div className="row wrap mt">
        <input className="rule-id" value={r.id} disabled={!admin} onChange={(e) => onChange({ id: e.target.value })} />
        <input className="grow" placeholder="What this rule is for" value={r.description} disabled={!admin} onChange={(e) => onChange({ description: e.target.value })} />
        <select value={category} disabled={!admin} onChange={(e) => onChange({ category: e.target.value })} title="Category this rule is filed under">
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select value={r.match ?? 'all'} disabled={!admin} onChange={(e) => onChange({ match: e.target.value as SelectionRule['match'] })}>
          <option value="always">Always</option>
          <option value="all">When ALL conditions match</option>
          <option value="any">When ANY condition matches</option>
        </select>
        {admin && (
          <button className="link small" onClick={onDelete}>
            delete rule
          </button>
        )}
      </div>
      {r.match !== 'always' && <ConditionEditor value={r.conditions ?? []} disabled={!admin} onChange={(c) => onChange({ conditions: c })} />}

      <h4 className="mt">Adds these sections</h4>
      <div className="inc-list">
        {!r.include.length && <div className="muted small">No sections yet.</div>}
        {r.include.map((inc, k) => {
          const { id, pages } = splitInclude(inc);
          const t = byId.get(id);
          return (
            <div key={`${inc}-${k}`} className="inc-item">
              <div className="grow">
                <div>
                  <strong>{t?.title ?? id}</strong> <span className="mono xsmall muted">{id}</span>
                </div>
                <div className="xsmall muted">
                  {t ? `${libraryCategory(t.category, categories)}${groupName(t) ? ` › ${groupName(t)}` : ''} · v${t.latestVersion} · ${t.pageCount} p` : 'Not in the library yet'}
                </div>
              </div>
              <input
                className="small"
                style={{ width: 110 }}
                placeholder="All pages"
                title="Only these pages, e.g. 1-3,6"
                value={pages}
                disabled={!admin}
                onChange={(e) => onChange({ include: r.include.map((x, j) => (j === k ? joinInclude(id, e.target.value) : x)) })}
              />
              {t ? (
                <Link className="icon" to={`/sections/${id}`} title="Open this section" onClick={(e) => dirty && !confirm('Leave without saving your rule changes?') && e.preventDefault()}>
                  <ExternalLink size={14} />
                </Link>
              ) : (
                <Link
                  className="badge warn link-badge"
                  to={`/sections/new?${new URLSearchParams({ id, title: r.description || id, category, returnTo: '/rules' })}`}
                  onClick={(e) => dirty && !confirm('Leave without saving your rule changes?') && e.preventDefault()}
                >
                  create it
                </Link>
              )}
              {admin && (
                <button className="icon" title="Remove" onClick={() => onChange({ include: r.include.filter((_, j) => j !== k) })}>
                  <X size={14} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {admin && (
        <div className="inc-add">
          <div className="seg">
            <button className={mode === 'library' ? 'on' : ''} onClick={() => setMode('library')}>
              Select from library
            </button>
            <button className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>
              Create new section
            </button>
          </div>
          {mode === 'library' ? (
            <>
              <div className="field">
                <label>Category</label>
                <select
                  value={pickCat}
                  onChange={(e) => {
                    setPickCat(e.target.value as LibraryCategory);
                    setPickGroup('');
                    setPickId('');
                  }}
                >
                  {categories.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Section</label>
                <select
                  value={pickGroup}
                  onChange={(e) => {
                    setPickGroup(e.target.value);
                    setPickId('');
                  }}
                >
                  <option value="">All sections</option>
                  {catGroups.map((x) => (
                    <option key={x.group.groupId} value={x.group.groupId}>
                      {'\u00a0\u00a0\u00a0'.repeat(x.depth)}
                      {x.group.name}
                    </option>
                  ))}
                  <option value="-">Not in a section</option>
                </select>
              </div>
              <div className="field">
                <label>Subsection</label>
                <select value={pickId} onChange={(e) => setPickId(e.target.value)}>
                  <option value="">{subs.length ? 'Choose…' : 'Nothing here'}</option>
                  {subs.map(({ t, path }) => (
                    <option key={t.templateId} value={t.templateId} disabled={ids.includes(t.templateId)}>
                      {path ? `${path} › ` : ''}
                      {t.title}
                      {ids.includes(t.templateId) ? ' — added' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Pages (optional)</label>
                <input style={{ width: 100 }} placeholder="e.g. 1-3" value={pickPages} onChange={(e) => setPickPages(e.target.value)} />
              </div>
              <button className="primary" disabled={!pickId} onClick={() => add(pickId, pickPages)}>
                Add
              </button>
            </>
          ) : (
            <>
              <div className="field">
                <label>New section ID</label>
                <input placeholder="e.g. SDD-14-ALBEDO" value={fresh.id} onChange={(e) => setFresh({ ...fresh, id: e.target.value.toUpperCase() })} />
              </div>
              <div className="field">
                <label>Title</label>
                <input placeholder="Remote albedometer" value={fresh.title} onChange={(e) => setFresh({ ...fresh, title: e.target.value })} />
              </div>
              <div className="field">
                <label>Put it in</label>
                <select value={fresh.groupId} onChange={(e) => setFresh({ ...fresh, groupId: e.target.value })}>
                  <option value="">{pickCat} — not in a section</option>
                  {categories.map((c) => (
                    <optgroup key={c} label={c}>
                      {flatGroups(groups, c).map((x) => (
                        <option key={x.group.groupId} value={x.group.groupId}>
                          {'\u00a0\u00a0\u00a0'.repeat(x.depth)}
                          {x.group.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
              <button className="primary" disabled={!fresh.id.trim()} onClick={() => void createNew()}>
                Save rule and create section
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, FilePlus2, GripVertical, PencilLine, Plus, Save, X } from 'lucide-react';
import { formatPageList, parsePageList, type ProductTemplate, type ProposalTemplate, type TemplateMeta } from '@proposal/shared';
import { api, templateBytes } from '../api';
import { useSession } from '../App';
import { PdfThumb } from '../components/Thumb';
import { Modal, Skeleton, timeAgo, useToast } from '../ui';
import { TemplateEditor } from './TemplateEditor';

type Draft = Omit<ProductTemplate, 'updatedAt' | 'updatedBy'> & { updatedAt?: string; isNew?: boolean };

/** Templates = product packages (Tier 1 / 2 / 3): an ordered set of sections a proposal starts from. */
export function ProductTemplatesPage() {
  const { me } = useSession();
  const admin = me.role === 'Admin';
  const toast = useToast();
  const [items, setItems] = useState<ProductTemplate[] | null>(null);
  const [library, setLibrary] = useState<TemplateMeta[]>([]);
  const [ruleSets, setRuleSets] = useState<ProposalTemplate[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  /** Section open in the inline editor: an id, '' for a new section, null when closed. */
  const [editing, setEditing] = useState<string | null>(null);

  async function load(select?: string) {
    const r = await api.products();
    const sorted = r.items.sort((a, b) => a.name.localeCompare(b.name));
    setItems(sorted);
    const s = sorted.find((x) => x.productTemplateId === (select ?? draft?.productTemplateId)) ?? sorted[0];
    if (s) {
      setDraft({ ...s });
      setDirty(false);
    }
  }

  useEffect(() => {
    void load().catch((e: Error) => toast('error', e.message));
    api.templates().then((r) => setLibrary(r.items), () => undefined);
    api.proposalTemplates().then((r) => setRuleSets(r.items), () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lib = useMemo(() => new Map(library.map((t) => [t.templateId, t])), [library]);
  const totalPages = (d: Pick<Draft, 'sections'>) => d.sections.reduce((n, s) => n + (s.pages?.length ?? lib.get(s.templateId)?.pageCount ?? 0), 0);
  const engineering = (d: Pick<Draft, 'sections'>) => d.sections.filter((s) => lib.get(s.templateId)?.docType === 'engineering').length;

  function edit(patch: Partial<Draft>) {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    setDirty(true);
  }

  function moveSection(from: number, to: number) {
    if (!draft || to < 0 || to >= draft.sections.length || from === to) return;
    const next = [...draft.sections];
    const [s] = next.splice(from, 1);
    next.splice(to, 0, s!);
    edit({ sections: next });
  }

  async function save() {
    if (!draft) return;
    try {
      const body = { name: draft.name, description: draft.description, sections: draft.sections, ruleSetId: draft.ruleSetId, combinedBom: draft.combinedBom };
      const r = draft.isNew
        ? await api.createProduct({ productTemplateId: draft.productTemplateId.toUpperCase(), ...body })
        : await api.updateProduct(draft.productTemplateId, { ...body, expectedUpdatedAt: draft.updatedAt });
      toast('ok', `${r.template.name} saved`);
      await load(r.template.productTemplateId);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  }

  function startNew(copy?: ProductTemplate) {
    setDraft({
      productTemplateId: copy ? `${copy.productTemplateId}-COPY` : 'TIER-',
      name: copy ? `${copy.name} (copy)` : '',
      description: copy?.description ?? '',
      sections: copy ? copy.sections.map((s) => ({ ...s })) : [],
      ruleSetId: copy?.ruleSetId ?? ruleSets[0]?.templateSetId,
      combinedBom: copy?.combinedBom ?? 'appendix',
      isNew: true,
    });
    setDirty(true);
  }

  if (items === null) return <Skeleton rows={8} />;

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Templates</h1>
          <p className="muted">A template is a ready-made proposal for one product tier: the sections it contains, in order. New proposals start from a template.</p>
        </div>
        {admin && (
          <button className="primary lg" onClick={() => startNew()}>
            <Plus size={18} /> New template
          </button>
        )}
      </header>

      <div className="ptemplates">
        <aside>
          {items.map((t) => (
            <button
              key={t.productTemplateId}
              className={`prod-card ${draft?.productTemplateId === t.productTemplateId && !draft.isNew ? 'on' : ''}`}
              onClick={() => {
                if (dirty && !confirm('Discard unsaved changes?')) return;
                setDraft({ ...t });
                setDirty(false);
              }}
            >
              <div className="mono xsmall muted">{t.productTemplateId}</div>
              <div className="tpl-title">{t.name}</div>
              <div className="muted xsmall">
                {t.sections.length} sections · {totalPages(t)} pages{engineering(t) ? ` · ${engineering(t)} with BOM` : ''}
              </div>
            </button>
          ))}
          {!items.length && <p className="muted small">No templates yet.</p>}
        </aside>

        {draft ? (
          <div className="card">
            <div className="row between wrap">
              <div className="grow">
                {draft.isNew ? (
                  <div className="fields">
                    <div className="field">
                      <label>ID (e.g. TIER-2)</label>
                      <input value={draft.productTemplateId} onChange={(e) => edit({ productTemplateId: e.target.value.toUpperCase() })} />
                    </div>
                  </div>
                ) : (
                  <div className="mono xsmall muted">
                    {draft.productTemplateId} · saved {draft.updatedAt ? timeAgo(draft.updatedAt) : ''}
                  </div>
                )}
              </div>
              {admin && (
                <div className="row">
                  {!draft.isNew && <button onClick={() => startNew(items.find((x) => x.productTemplateId === draft.productTemplateId))}>Duplicate</button>}
                  <button className="primary" disabled={!dirty || !draft.name} onClick={() => void save()}>
                    <Save size={16} /> {draft.isNew ? 'Create template' : 'Save'}
                  </button>
                </div>
              )}
            </div>
            <div className="fields">
              <div className="field wide">
                <label>Name</label>
                <input value={draft.name} disabled={!admin} onChange={(e) => edit({ name: e.target.value })} placeholder="Tier 2 — SCADA with plant control" />
              </div>
              <div className="field wide">
                <label>What it is for</label>
                <input value={draft.description ?? ''} disabled={!admin} onChange={(e) => edit({ description: e.target.value })} />
              </div>
              <div className="field">
                <label>Rule set for proposals from this template</label>
                <select value={draft.ruleSetId ?? ''} disabled={!admin} onChange={(e) => edit({ ruleSetId: e.target.value || undefined })}>
                  <option value="">None</option>
                  {ruleSets.map((r) => (
                    <option key={r.templateSetId} value={r.templateSetId}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Combined bill of materials</label>
                <select value={draft.combinedBom ?? 'appendix'} disabled={!admin} onChange={(e) => edit({ combinedBom: e.target.value as Draft['combinedBom'] })}>
                  <option value="appendix">In the appendix (end)</option>
                  <option value="top">At the top</option>
                  <option value="none">Do not add</option>
                </select>
              </div>
            </div>

            <div className="row between mt">
              <h3>
                Sections <span className="muted">({draft.sections.length} · {totalPages(draft)} pages)</span>
              </h3>
              {admin && (
                <div className="row">
                  <button onClick={() => setEditing('')}>
                    <FilePlus2 size={16} /> New section
                  </button>
                  <button
                    onClick={() => {
                      setPick(new Set());
                      setAdding(true);
                    }}
                  >
                    <Plus size={16} /> Add sections
                  </button>
                </div>
              )}
            </div>
            <ol className="sec-list">
              {draft.sections.map((s, i) => {
                const t = lib.get(s.templateId);
                return (
                  <li
                    key={s.templateId}
                    className={dragIdx === i ? 'dragging' : ''}
                    draggable={admin}
                    onDragStart={() => setDragIdx(i)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragIdx !== null) moveSection(dragIdx, i);
                      setDragIdx(null);
                    }}
                  >
                    {admin && <GripVertical size={16} className="grip" />}
                    {t ? (
                      <PdfThumb cacheKey={`tpl|${t.templateId}@${t.latestVersion}`} load={() => templateBytes(t.templateId, t.latestVersion)} p={s.pages?.[0] ?? 1} width={44} />
                    ) : (
                      <div className="thumb" style={{ width: 44, height: 57 }} />
                    )}
                    <div className="grow">
                      <div>
                        <button className="link sec-open" onClick={() => setEditing(s.templateId)} title="Open and edit this section">
                          <strong className="small">{s.templateId}</strong> <span className="small">{t?.title ?? 'not in the section library'}</span> <PencilLine size={13} />
                        </button>
                        {t?.docType === 'engineering' && <span className="badge">BOM</span>}
                      </div>
                      <div className="row xsmall muted">
                        Pages:
                        <input
                          className="pages-input"
                          disabled={!admin}
                          placeholder={`all ${t?.pageCount ?? ''}`}
                          defaultValue={s.pages ? formatPageList(s.pages) : ''}
                          onBlur={(e) => {
                            const v = e.target.value.trim();
                            try {
                              const sections = [...draft.sections];
                              sections[i] = v ? { templateId: s.templateId, pages: parsePageList(v) } : { templateId: s.templateId };
                              edit({ sections });
                            } catch {
                              toast('error', `"${v}" is not a page list like 1-3,6`);
                            }
                          }}
                        />
                      </div>
                    </div>
                    {admin && (
                      <div className="row">
                        <button className="icon" disabled={i === 0} onClick={() => moveSection(i, i - 1)} aria-label="Move up">
                          <ChevronUp size={16} />
                        </button>
                        <button className="icon" disabled={i === draft.sections.length - 1} onClick={() => moveSection(i, i + 1)} aria-label="Move down">
                          <ChevronDown size={16} />
                        </button>
                        <button className="icon" onClick={() => edit({ sections: draft.sections.filter((_, j) => j !== i) })} aria-label="Remove">
                          <X size={16} />
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
              {!draft.sections.length && <li className="muted small">No sections yet. Add sections from the section library.</li>}
            </ol>
          </div>
        ) : (
          <div className="card muted">Choose a template, or create one.</div>
        )}
      </div>

      {editing !== null && (
        <Modal title={editing ? `Section ${editing}` : 'New section for this template'} onClose={() => setEditing(null)} wide>
          <TemplateEditor
            key={editing || 'new'}
            sectionId={editing || null}
            onDone={(savedId) => {
              api.templates().then((r) => setLibrary(r.items), () => undefined);
              if (!editing && savedId && draft && !draft.sections.some((x) => x.templateId === savedId)) {
                edit({ sections: [...draft.sections, { templateId: savedId }] });
                toast('ok', `${savedId} added to this template — save the template to keep it`);
              }
              setEditing(null);
            }}
          />
        </Modal>
      )}

      {adding && draft && (
        <Modal title="Add sections" onClose={() => setAdding(false)} wide>
          <input placeholder="Search sections" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="pick-list">
            {library
              .filter((t) => !draft.sections.some((s) => s.templateId === t.templateId))
              .filter((t) => `${t.templateId} ${t.title} ${t.category}`.toLowerCase().includes(q.toLowerCase()))
              .map((t) => (
                <label key={t.templateId} className="check pick">
                  <input
                    type="checkbox"
                    checked={pick.has(t.templateId)}
                    onChange={(e) => {
                      const n = new Set(pick);
                      if (e.target.checked) n.add(t.templateId);
                      else n.delete(t.templateId);
                      setPick(n);
                    }}
                  />
                  <span className="mono small">{t.templateId}</span> {t.title} <span className="muted xsmall">· {t.pageCount} p</span>
                  {t.docType === 'engineering' && <span className="badge">BOM</span>}
                </label>
              ))}
          </div>
          <div className="row end">
            <button onClick={() => setAdding(false)}>Cancel</button>
            <button
              className="primary"
              disabled={!pick.size}
              onClick={() => {
                // New sections go in their library position order among the existing ones.
                const added = [...draft.sections, ...[...pick].map((templateId) => ({ templateId }))];
                const order = (id: string) => lib.get(id)?.defaultOrder ?? 1e9;
                const merged = [...draft.sections];
                for (const s of added.slice(draft.sections.length)) {
                  const at = merged.findIndex((x) => order(x.templateId) > order(s.templateId));
                  merged.splice(at < 0 ? merged.length : at, 0, s);
                }
                edit({ sections: merged });
                setAdding(false);
              }}
            >
              Add {pick.size} section(s)
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

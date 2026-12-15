import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, FilePlus2, Replace, Save, Trash2 } from 'lucide-react';
import { countPages, flatGroups, LIBRARY_CATEGORIES, type SectionGroup, type BomLine, type BomSource, type Condition, type DocType, type ProposalTemplate, type TemplateMeta, type TemplateVersion } from '@proposal/shared';
import { BomEditor } from '../components/BomEditor';
import { clearBomCache } from '../bomBundle';
import { api, templateBytes } from '../api';
import { useSession } from '../App';
import { ConditionEditor } from '../components/ConditionEditor';
import { PdfThumb } from '../components/Thumb';
import { Modal, Skeleton, timeAgo, useToast } from '../ui';

type Item = { key: string; from: 'template'; v: number; p: number } | { key: string; from: 'upload'; fileId: string; p: number };
type Upload = { fileId: string; name: string; uploadKey: string; bytes: Uint8Array; pageCount: number };

let seq = 0;
const nextKey = () => `k${++seq}`;

/** Section editor: a route page (/sections/:id) or embedded in a template (`sectionId` + `onDone`). */
export function TemplateEditor({ sectionId, onDone }: { sectionId?: string | null; onDone?: (savedId?: string) => void } = {}) {
  const params0 = useParams();
  const embedded = onDone !== undefined;
  const routeId = embedded ? sectionId ?? undefined : params0.templateId;
  const isNew = !routeId;
  const [params] = useSearchParams();
  const returnTo = params.get('returnTo');
  const nav = useNavigate();
  const toast = useToast();
  const { me, schema } = useSession();
  const numericFields = schema.fields.filter((f) => f.type === 'number');
  const admin = me.role === 'Admin';

  const [meta, setMeta] = useState<TemplateMeta | null>(null);
  const [versions, setVersions] = useState<TemplateVersion[]>([]);
  const [mult, setMult] = useState<{ fields: string[]; unit: string }>({ fields: [], unit: '' });
  const [form, setForm] = useState({ templateId: (params.get('id') ?? '').toUpperCase(), title: params.get('title') ?? '', category: params.get('category') || LIBRARY_CATEGORIES[0]!, groupId: params.get('group') ?? '', owningTeam: 'Engineering', defaultOrder: '1000', kind: 'section', docType: 'text' as DocType });
  const [groups, setGroups] = useState<SectionGroup[]>([]);
  const [categories, setCategories] = useState<string[]>([...LIBRARY_CATEGORIES]);
  const [bom, setBom] = useState<BomLine[]>([]);
  const [bomDirty, setBomDirty] = useState(false);
  const [bomSource, setBomSource] = useState<BomSource | { fileName: string; sheet?: string } | undefined>(undefined);
  const [items, setItems] = useState<Item[]>([]);
  const [baseVersion, setBaseVersion] = useState(0);
  const [uploads, setUploads] = useState<Map<string, Upload>>(new Map());
  const [selected, setSelected] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [detailsState, setDetailsState] = useState<'' | 'saving' | 'saved'>('');
  const [picker, setPicker] = useState<{ upload: Upload; mode: 'insert' | 'replace'; chosen: Set<number> } | null>(null);
  const [sets, setSets] = useState<ProposalTemplate[]>([]);
  const [linkOn, setLinkOn] = useState(false);
  const [link, setLink] = useState<{ templateSetId: string; match: 'all' | 'any' | 'always'; conditions: Condition[]; pages: string }>({
    templateSetId: '',
    match: 'all',
    conditions: [],
    pages: '',
  });
  const dragKey = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const pendingMode = useRef<'insert' | 'replace'>('insert');

  function loadVersion(v: number, pageCount: number) {
    setItems(Array.from({ length: pageCount }, (_, i) => ({ key: nextKey(), from: 'template' as const, v, p: i + 1 })));
    setBaseVersion(v);
    setSelected(null);
    setDirty(false);
  }

  useEffect(() => {
    api.groups().then(
      (r) => {
        setGroups(r.items);
        setCategories(r.categories);
      },
      () => undefined,
    );
    api.proposalTemplates().then((r) => {
      setSets(r.items);
      setLink((l) => ({ ...l, templateSetId: l.templateSetId || r.items[0]?.templateSetId || '' }));
    }, () => undefined);
    if (isNew) return;
    api.template(routeId!).then(
      (r) => {
        setMeta(r.template);
        setVersions(r.versions);
        setForm({
          templateId: r.template.templateId,
          title: r.template.title,
          category: r.template.category,
          groupId: r.template.groupId ?? '',
          owningTeam: r.template.owningTeam ?? 'Engineering',
          defaultOrder: String(r.template.defaultOrder),
          kind: r.template.kind,
          docType: r.template.docType ?? 'text',
        });
        setMult({ fields: r.template.bomMultiplierFields ?? [], unit: r.template.bomUnitName ?? '' });
        const latestV = r.versions.find((x) => x.version === r.template.latestVersion);
        setBom(latestV?.bom ?? []);
        setBomSource(latestV?.bomSource);
        setBomDirty(false);
        const latest = r.versions.find((x) => x.version === r.template.latestVersion);
        loadVersion(r.template.latestVersion, latest?.pageCount ?? r.template.pageCount ?? 0);
      },
      (e: Error) => toast('error', e.message),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeId]);

  const thumbFor = (it: Item, width: number) =>
    it.from === 'template' ? (
      <PdfThumb cacheKey={`tpl|${routeId}@${it.v}`} load={() => templateBytes(routeId!, it.v)} p={it.p} width={width} />
    ) : (
      <PdfThumb cacheKey={`up|${it.fileId}`} load={async () => uploads.get(it.fileId)!.bytes} p={it.p} width={width} />
    );

  function change(next: Item[]) {
    setItems(next);
    setDirty(true);
  }

  async function onFile(file: File) {
    setBusy(`Reading ${file.name}…`);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const pageCount = await countPages(bytes);
      const { uploadKey, url } = await api.templateUploadUrl();
      const put = await fetch(url, { method: 'PUT', body: bytes, headers: { 'content-type': 'application/pdf' } });
      if (!put.ok) throw new Error(`Upload failed (${put.status})`);
      const up: Upload = { fileId: nextKey(), name: file.name, uploadKey, bytes, pageCount };
      setUploads((m) => new Map(m).set(up.fileId, up));
      const all = new Set(Array.from({ length: pageCount }, (_, i) => i + 1));
      if (pendingMode.current === 'replace') setPicker({ upload: up, mode: 'replace', chosen: new Set([1]) });
      else if (pageCount === 1 && items.length > 0) insert(up, [1]);
      else if (items.length === 0) insert(up, [...all]);
      else setPicker({ upload: up, mode: 'insert', chosen: all });
    } catch (e) {
      toast('error', (e as Error).message.includes('PDF') ? (e as Error).message : `Could not read ${file.name} as a PDF`);
    } finally {
      setBusy(null);
    }
  }

  function insert(up: Upload, pages: number[], replaceKey?: string) {
    const newItems: Item[] = pages.map((p) => ({ key: nextKey(), from: 'upload', fileId: up.fileId, p }));
    const at = replaceKey ?? selected;
    const idx = at ? items.findIndex((x) => x.key === at) : -1;
    if (replaceKey && idx >= 0) change([...items.slice(0, idx), ...newItems, ...items.slice(idx + 1)]);
    else if (idx >= 0) change([...items.slice(0, idx + 1), ...newItems, ...items.slice(idx + 1)]);
    else change([...items, ...newItems]);
    toast('ok', replaceKey ? 'Page replaced — save to publish a new version' : `${pages.length} page(s) added — save to publish`);
  }

  function choose(mode: 'insert' | 'replace') {
    pendingMode.current = mode;
    fileInput.current?.click();
  }

  function onDrop(targetKey: string) {
    const k = dragKey.current;
    dragKey.current = null;
    if (!k || k === targetKey) return;
    const from = items.findIndex((x) => x.key === k);
    const to = items.findIndex((x) => x.key === targetKey);
    const next = [...items];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it!);
    change(next);
  }

  async function save() {
    const templateId = form.templateId.trim().toUpperCase();
    if (!items.length) return toast('error', 'A section needs at least one page');
    setBusy('Publishing new version…');
    try {
      const r = await api.registerTemplate({
        mode: isNew ? 'new' : 'update',
        templateId,
        title: form.title,
        category: form.category,
        groupId: form.groupId || undefined,
        owningTeam: form.owningTeam,
        kind: form.kind as TemplateMeta['kind'],
        docType: form.docType,
        bomMultiplierFields: mult.fields,
        bomUnitName: mult.unit,
        defaultOrder: Number(form.defaultOrder),
        pages: items.map((it) =>
          it.from === 'template' ? { from: 'template' as const, v: it.v, p: it.p } : { from: 'upload' as const, uploadKey: uploads.get(it.fileId)!.uploadKey, p: it.p },
        ),
        ...(linkOn && link.templateSetId ? { link: { templateSetId: link.templateSetId, match: link.match, conditions: link.conditions, pages: link.pages } } : {}),
      });
      if (form.docType === 'engineering' && bomDirty && bom.length && bomSource) {
        if (bomSource) await api.setBom(r.template.templateId, bom, bomSource, r.template.latestVersion);
        setBomDirty(false);
      }
      toast('ok', `${r.template.templateId} v${r.template.latestVersion} published (${r.template.pageCount} pages)${r.linkedRule ? ` · rule ${r.linkedRule.id} added` : ''}`);
      setDirty(false);
      setUploads(new Map());
      clearBomCache(r.template.templateId);
      if (embedded) onDone?.(r.template.templateId);
      else if (isNew && returnTo) nav(returnTo);
      else if (isNew) nav(`/sections/${r.template.templateId}`, { replace: true });
      else {
        const d = await api.template(templateId);
        setMeta(d.template);
        setVersions(d.versions);
        loadVersion(d.template.latestVersion, d.template.pageCount ?? 0);
      }
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  // Details and BOM quantity settings save automatically (no publish needed).
  const detailsKey = JSON.stringify([form.title, form.category, form.groupId, form.defaultOrder, form.docType, [...mult.fields].sort(), mult.unit.trim()]);
  const savedKey = meta
    ? JSON.stringify([meta.title, meta.category, meta.groupId ?? '', String(meta.defaultOrder), meta.docType ?? 'text', [...(meta.bomMultiplierFields ?? [])].sort(), meta.bomUnitName ?? ''])
    : '';
  useEffect(() => {
    if (!meta || isNew || !admin || meta.templateId !== form.templateId || detailsKey === savedKey) return;
    if (!form.title.trim() || !Number.isFinite(Number(form.defaultOrder))) return;
    const t = setTimeout(() => {
      setDetailsState('saving');
      api
        .updateTemplate(meta.templateId, { title: form.title, category: form.category, groupId: form.groupId || null, defaultOrder: Number(form.defaultOrder), docType: form.docType, bomMultiplierFields: mult.fields, bomUnitName: mult.unit })
        .then(
          (r) => {
            clearBomCache(meta.templateId);
            setMeta(r.template);
            setDetailsState('saved');
          },
          (e: Error) => {
            setDetailsState('');
            toast('error', e.message);
          },
        );
    }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailsKey, savedKey]);
  const savedNote = detailsState === 'saving' ? 'Saving…' : detailsState === 'saved' ? 'Saved automatically' : 'Changes save automatically';

  async function toggleRetired() {
    if (!meta) return;
    const r = await api.updateTemplate(meta.templateId, { status: meta.status === 'retired' ? 'active' : 'retired' });
    setMeta(r.template);
    toast('ok', r.template.status === 'retired' ? 'Retired — no longer offered in new proposals' : 'Restored');
  }

  const sel = useMemo(() => items.find((x) => x.key === selected) ?? null, [items, selected]);
  if (!isNew && !meta) return <Skeleton rows={10} />;

  return (
    <section>
      <header className="page-head">
        <div>
          {!embedded && (
            <button className="link small" onClick={() => nav(returnTo ?? '/sections')}>
              <ArrowLeft size={14} /> {returnTo ? 'Back to rules' : 'Section library'}
            </button>
          )}
          <h1>{isNew ? 'New section' : `${meta!.templateId} — ${meta!.title}`}</h1>
          {!isNew && (
            <p className="muted small">
              Latest v{meta!.latestVersion} · {meta!.pageCount} pages · {meta!.status}
            </p>
          )}
        </div>
        {admin && (
          <div className="row">
            {!isNew && <button onClick={() => void toggleRetired()}>{meta!.status === 'retired' ? 'Restore' : 'Retire'}</button>}
            <button className="primary lg" disabled={!!busy || (!isNew && !dirty) || !form.title || !form.templateId} onClick={() => void save()}>
              <Save size={16} /> {isNew ? 'Create section' : `Publish v${(meta?.latestVersion ?? 0) + 1}`}
            </button>
          </div>
        )}
      </header>

      <div className="editor-grid">
        <div className="card">
          <div className="row between wrap">
            <h3>
              Pages <span className="muted">({items.length})</span> {dirty && <span className="badge warn">unsaved</span>}
            </h3>
            {admin && (
              <div className="row wrap">
                <button onClick={() => choose('insert')} disabled={!!busy}>
                  <FilePlus2 size={16} /> {selected ? 'Insert PDF pages after selected' : 'Add PDF pages'}
                </button>
                <button onClick={() => choose('replace')} disabled={!selected || !!busy}>
                  <Replace size={16} /> Replace selected page
                </button>
                <button onClick={() => selected && change(items.filter((x) => x.key !== selected))} disabled={!selected}>
                  <Trash2 size={16} /> Remove
                </button>
              </div>
            )}
            <input
              ref={fileInput}
              type="file"
              accept="application/pdf"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onFile(f);
                e.target.value = '';
              }}
            />
          </div>
          {busy && <div className="muted small">{busy}</div>}
          {!isNew && versions.length > 1 && (
            <div className="row small">
              Start from version:
              <select
                value={baseVersion}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (dirty && !confirm('Discard unsaved page changes?')) return;
                  loadVersion(v, versions.find((x) => x.version === v)?.pageCount ?? 0);
                }}
              >
                {versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    v{v.version} · {v.pageCount} p · {timeAgo(v.createdAt)} by {v.uploadedBy}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="page-wall">
            {items.map((it, i) => (
              <div
                key={it.key}
                className={`page-card ${selected === it.key ? 'selected' : ''} ${it.from === 'upload' ? 'new' : ''}`}
                draggable={admin}
                onDragStart={() => (dragKey.current = it.key)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => onDrop(it.key)}
                onClick={() => setSelected(selected === it.key ? null : it.key)}
              >
                {thumbFor(it, 110)}
                <div className="row between xsmall">
                  <span>#{i + 1}</span>
                  <span className="muted">{it.from === 'template' ? `v${it.v} p.${it.p}` : `new p.${it.p}`}</span>
                </div>
              </div>
            ))}
            {!items.length && (
              <button className="drop-zone" onClick={() => choose('insert')} disabled={!admin}>
                <FilePlus2 size={22} />
                Upload a PDF to start this section
              </button>
            )}
          </div>
        </div>

        <aside className="stack">
          <div className="card">
            <h3>Details</h3>
            <div className="fields one">
              {isNew && (
                <div className="field">
                  <label>Template ID (e.g. SDD-13-NERC-CIP)</label>
                  <input value={form.templateId} onChange={(e) => setForm({ ...form, templateId: e.target.value.toUpperCase() })} />
                </div>
              )}
              <div className="field">
                <label>Title</label>
                <input value={form.title} disabled={!admin} onChange={(e) => setForm({ ...form, title: e.target.value })} />
              </div>
              <div className="field">
                <label>Document type</label>
                <select value={form.docType} disabled={!admin} onChange={(e) => setForm({ ...form, docType: e.target.value as DocType })}>
                  <option value="text">Text only</option>
                  <option value="engineering">Engineering (can carry a bill of materials)</option>
                </select>
              </div>
              <div className="field">
                <label>Category</label>
                <select
                  value={form.category}
                  disabled={!admin}
                  onChange={(e) => setForm({ ...form, category: e.target.value, groupId: groups.find((g) => g.groupId === form.groupId)?.category === e.target.value ? form.groupId : '' })}
                >
                  {[...new Set([...categories, form.category])].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Section</label>
                <select value={form.groupId} disabled={!admin} onChange={(e) => setForm({ ...form, groupId: e.target.value })}>
                  <option value="">— not in a section —</option>
                  {flatGroups(groups, form.category).map((x) => (
                    <option key={x.group.groupId} value={x.group.groupId}>
                      {'\u00a0\u00a0\u00a0'.repeat(x.depth)}
                      {x.group.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Position in proposals (lower = earlier)</label>
                <input value={form.defaultOrder} disabled={!admin} onChange={(e) => setForm({ ...form, defaultOrder: e.target.value })} />
              </div>
              <div className="field">
                <label>Owning team</label>
                <input value={form.owningTeam} disabled={!admin || !isNew} onChange={(e) => setForm({ ...form, owningTeam: e.target.value })} />
              </div>
            </div>
            {admin && !isNew && <p className="muted xsmall">{savedNote}</p>}
          </div>

          {admin && (
            <div className="card">
              <label className="check">
                <input type="checkbox" checked={linkOn} onChange={(e) => setLinkOn(e.target.checked)} /> Link to the intake form when publishing
              </label>
              {linkOn && (
                <>
                  <div className="fields one">
                    <div className="field">
                      <label>Rule set</label>
                      <select value={link.templateSetId} onChange={(e) => setLink({ ...link, templateSetId: e.target.value })}>
                        {sets.map((t) => (
                          <option key={t.templateSetId} value={t.templateSetId}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label>Include</label>
                      <select value={link.match} onChange={(e) => setLink({ ...link, match: e.target.value as 'all' | 'any' | 'always' })}>
                        <option value="all">When ALL conditions match</option>
                        <option value="any">When ANY condition matches</option>
                        <option value="always">Always</option>
                      </select>
                    </div>
                    <div className="field">
                      <label>Only these pages (optional, e.g. 1-3,6)</label>
                      <input value={link.pages} onChange={(e) => setLink({ ...link, pages: e.target.value })} />
                    </div>
                  </div>
                  {link.match !== 'always' && <ConditionEditor value={link.conditions} onChange={(c) => setLink({ ...link, conditions: c })} />}
                </>
              )}
            </div>
          )}

          {form.docType === 'engineering' && (
            <div className="card">
              <h3>BOM quantity</h3>
              <p className="muted xsmall">Multiply this BOM by intake answers (summed). Leave all unticked for one set per proposal.</p>
              <div className="checks">
                {numericFields.map((f) => (
                  <label key={f.key}>
                    <input
                      type="checkbox"
                      disabled={!admin}
                      checked={mult.fields.includes(f.key)}
                      onChange={(e) => setMult({ ...mult, fields: e.target.checked ? [...mult.fields, f.key] : mult.fields.filter((x) => x !== f.key) })}
                    />
                    {f.label}
                  </label>
                ))}
              </div>
              <div className="field mt">
                <label>Name of one unit (e.g. FNE, MET station)</label>
                <input value={mult.unit} disabled={!admin} onChange={(e) => setMult({ ...mult, unit: e.target.value })} />
              </div>
              {admin && !isNew && <p className="muted xsmall">{savedNote}</p>}
            </div>
          )}

          {form.docType === 'engineering' && (
            <div className="card">
              <BomEditor
                lines={bom}
                source={bomSource}
                readOnly={!admin}
                pending={bomDirty}
                onImport={async (r) => {
                  if (r.errors.length) toast('error', r.errors.slice(0, 3).join(' · '));
                  if (!r.lines.length) return;
                  setBom(r.lines);
                  setBomSource(r.source);
                  if (isNew) {
                    setBomDirty(true);
                    toast('ok', `${r.lines.length} parts read from ${r.source.fileName} — they are saved when you create the section`);
                    return;
                  }
                  try {
                    await api.setBom(meta!.templateId, r.lines, r.source);
                    clearBomCache(meta!.templateId);
                    setBomDirty(false);
                    setBomSource({ ...r.source, rows: r.lines.length, importedBy: me.name, importedAt: new Date().toISOString() });
                    toast('ok', `${r.lines.length} parts imported from ${r.source.fileName}${r.source.sheet ? ` (${r.source.sheet})` : ''} into v${meta!.latestVersion}`);
                  } catch (e) {
                    setBomDirty(true);
                    toast('error', (e as Error).message);
                  }
                }}
                fileName={`${form.templateId || 'section'} BOM.xlsx`}
              />
            </div>
          )}

          <div className="card">
            <h3>Selected page</h3>
            {sel ? thumbFor(sel, 300) : <p className="muted small">Click a page to see it larger. Drag pages to reorder.</p>}
          </div>
        </aside>
      </div>

      {picker && (
        <Modal title={picker.mode === 'replace' ? `Replace with a page from ${picker.upload.name}` : `Pages to add from ${picker.upload.name}`} onClose={() => setPicker(null)} wide>
          <div className="page-wall">
            {Array.from({ length: picker.upload.pageCount }, (_, i) => i + 1).map((p) => {
              const on = picker.chosen.has(p);
              return (
                <div
                  key={p}
                  className={`page-card ${on ? 'selected' : ''}`}
                  onClick={() => {
                    const next = new Set(picker.mode === 'replace' ? [] : picker.chosen);
                    if (on && picker.mode !== 'replace') next.delete(p);
                    else next.add(p);
                    setPicker({ ...picker, chosen: next });
                  }}
                >
                  <PdfThumb cacheKey={`up|${picker.upload.fileId}`} load={async () => picker.upload.bytes} p={p} width={110} />
                  <div className="xsmall">p.{p}</div>
                </div>
              );
            })}
          </div>
          <div className="row end">
            <button onClick={() => setPicker(null)}>Cancel</button>
            <button
              className="primary"
              disabled={!picker.chosen.size}
              onClick={() => {
                const pages = [...picker.chosen].sort((a, b) => a - b);
                insert(picker.upload, pages, picker.mode === 'replace' ? selected ?? undefined : undefined);
                setPicker(null);
              }}
            >
              {picker.mode === 'replace' ? 'Replace page' : `Add ${picker.chosen.size} page(s)`}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

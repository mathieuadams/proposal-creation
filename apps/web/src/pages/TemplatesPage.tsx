import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronRight, FolderPlus, Pencil, Plus, Search, Settings2, Trash2 } from 'lucide-react';
import { childGroups, descendantIds, flatGroups, LIBRARY_CATEGORIES, libraryCategory, type SectionGroup, type TemplateMeta } from '@proposal/shared';
import { api, templateBytes } from '../api';
import { useSession } from '../App';
import { PdfThumb } from '../components/Thumb';
import { Modal, Skeleton, useToast } from '../ui';

type GroupEdit = { group?: SectionGroup; name: string; category: string; parentId: string };

/** Section library: category → sections → nested sections → subsections (each with its versions). */
export function TemplatesPage() {
  const { me } = useSession();
  const admin = me.role === 'Admin';
  const nav = useNavigate();
  const toast = useToast();
  const [items, setItems] = useState<TemplateMeta[] | null>(null);
  const [groups, setGroups] = useState<SectionGroup[]>([]);
  const [categories, setCategories] = useState<string[]>([...LIBRARY_CATEGORIES]);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string>(() => sessionStorage.getItem('lib-cat') ?? '');
  const [showRetired, setShowRetired] = useState(false);
  const [closed, setClosed] = useState<Set<string>>(() => new Set(JSON.parse(sessionStorage.getItem('lib-closed') ?? '[]') as string[]));
  const [edit, setEdit] = useState<GroupEdit | null>(null);
  const [catEdit, setCatEdit] = useState<{ list: { orig?: string; name: string }[]; added: string } | null>(null);

  const load = useCallback(() => {
    api.templates(admin).then((r) => setItems(r.items), (e: Error) => toast('error', e.message));
    api.groups().then(
      (r) => {
        setGroups(r.items);
        setCategories(r.categories);
      },
      (e: Error) => toast('error', e.message),
    );
  }, [admin, toast]);
  useEffect(load, [load]);

  const pick = (c: string) => {
    setCat(c);
    sessionStorage.setItem('lib-cat', c);
  };
  const toggle = (k: string) =>
    setClosed((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      sessionStorage.setItem('lib-closed', JSON.stringify([...n]));
      return n;
    });

  const catOf = (t: TemplateMeta) => libraryCategory(t.category, categories);
  const visible = (items ?? []).filter(
    (t) => (showRetired || t.status !== 'retired') && `${t.templateId} ${t.title} ${t.category} ${t.owningTeam ?? ''}`.toLowerCase().includes(q.toLowerCase()),
  );
  const groupIds = useMemo(() => new Set(groups.map((g) => g.groupId)), [groups]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of visible) m.set(catOf(t), (m.get(catOf(t)) ?? 0) + 1);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, categories]);
  /** Subsections in a section and everything below it (for counts and search). */
  const under = (g: SectionGroup) => {
    const ids = descendantIds(groups, g.groupId);
    return visible.filter((t) => t.groupId && ids.has(t.groupId));
  };

  async function saveGroup() {
    if (!edit) return;
    try {
      if (edit.group) await api.updateGroup(edit.group.groupId, { name: edit.name, category: edit.category, parentId: edit.parentId || null });
      else await api.createGroup({ name: edit.name, category: edit.category, ...(edit.parentId ? { parentId: edit.parentId } : {}) });
      toast('ok', edit.group ? 'Section updated' : `Section ${edit.name} created`);
      setEdit(null);
      load();
    } catch (e) {
      toast('error', (e as Error).message);
    }
  }

  async function removeGroup(g: SectionGroup) {
    if (!confirm(`Delete the section ${g.name}? It must be empty.`)) return;
    try {
      await api.deleteGroup(g.groupId);
      load();
    } catch (e) {
      toast('error', (e as Error).message);
    }
  }

  async function saveCats() {
    if (!catEdit) return;
    try {
      const list = catEdit.list.map((c) => c.name.trim()).filter(Boolean);
      // Each rename moves its sections and subsections into the new name.
      const renames = catEdit.list.filter((x) => x.orig && x.name.trim() && x.orig !== x.name.trim()).map((x) => ({ from: x.orig!, to: x.name.trim() }));
      const r = await api.saveCategories(list, renames);
      setCategories(r.categories);
      setCatEdit(null);
      toast('ok', 'Categories saved');
      load();
    } catch (e) {
      toast('error', (e as Error).message);
    }
  }

  const cards = (list: TemplateMeta[]) => (
    <div className="tpl-grid compact">
      {list.map((t) => (
        <button key={t.templateId} className={`tpl-card ${t.status === 'retired' ? 'retired' : ''}`} onClick={() => nav(`/sections/${t.templateId}`)}>
          <PdfThumb cacheKey={`tpl|${t.templateId}@${t.latestVersion}`} load={() => templateBytes(t.templateId, t.latestVersion)} p={1} width={120} />
          <div className="tpl-meta">
            <div className="mono xsmall">{t.templateId}</div>
            <div className="tpl-title">{t.title}</div>
            <div className="muted xsmall">
              {t.docType === 'engineering' ? 'Engineering' : 'Text'} · {t.pageCount} p · {t.latestVersion} version{t.latestVersion === 1 ? '' : 's'}
              {t.status === 'retired' ? ' · retired' : ''}
            </div>
          </div>
        </button>
      ))}
    </div>
  );

  const groupBlock = (g: SectionGroup, depth: number): ReactElement | null => {
    const all = under(g);
    if (q && !all.length) return null;
    const own = visible.filter((t) => t.groupId === g.groupId);
    const kids = childGroups(groups, g.category, g.groupId);
    const open = !closed.has(g.groupId);
    return (
      <div key={g.groupId} className={`lib-group depth-${Math.min(depth, 3)}`}>
        <div className="lib-group-head">
          <button className="link" onClick={() => toggle(g.groupId)}>
            {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />} <strong>{g.name}</strong>{' '}
            <span className="muted small">
              {kids.length ? `${kids.length} section${kids.length === 1 ? '' : 's'} · ` : ''}
              {all.length} subsection{all.length === 1 ? '' : 's'}
            </span>
          </button>
          {admin && (
            <div className="row">
              <button className="small" title="New section inside this one" onClick={() => setEdit({ name: '', category: g.category, parentId: g.groupId })}>
                <FolderPlus size={14} /> Section
              </button>
              <button className="small" onClick={() => nav(`/sections/new?${new URLSearchParams({ group: g.groupId, category: g.category })}`)}>
                <Plus size={14} /> Subsection
              </button>
              <button className="icon" title="Rename or move" onClick={() => setEdit({ group: g, name: g.name, category: g.category, parentId: g.parentId ?? '' })}>
                <Pencil size={14} />
              </button>
              <button className="icon" title="Delete (empty sections only)" onClick={() => void removeGroup(g)}>
                <Trash2 size={14} />
              </button>
            </div>
          )}
        </div>
        {open && (
          <div className="lib-group-body">
            {kids.map((k) => groupBlock(k, depth + 1))}
            {own.length > 0 && cards(own)}
            {!own.length && !kids.length && <div className="muted small pad">Empty{admin ? ' — add a section or a subsection.' : '.'}</div>}
          </div>
        )}
      </div>
    );
  };

  const cats = cat ? [cat] : categories;

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Section library</h1>
          <p className="muted">Categories hold sections, sections can hold more sections (Design › MET station), and subsections keep their own versions.</p>
        </div>
        {admin && (
          <div className="row">
            <button onClick={() => setCatEdit({ list: categories.map((c) => ({ orig: c, name: c })), added: '' })}>
              <Settings2 size={16} /> Categories
            </button>
            <button className="primary lg" onClick={() => setEdit({ name: '', category: cat || categories[0]!, parentId: '' })}>
              <FolderPlus size={18} /> New section
            </button>
          </div>
        )}
      </header>
      <div className="tabs-pills">
        <button className={cat === '' ? 'on' : ''} onClick={() => pick('')}>
          All <span className="count">{visible.length}</span>
        </button>
        {categories.map((c) => (
          <button key={c} className={cat === c ? 'on' : ''} onClick={() => pick(c)}>
            {c} <span className="count">{counts.get(c) ?? 0}</span>
          </button>
        ))}
      </div>
      <div className="filters">
        <div className="search">
          <Search size={16} />
          <input placeholder="Search subsections" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {admin && (
          <label className="check">
            <input type="checkbox" checked={showRetired} onChange={(e) => setShowRetired(e.target.checked)} /> Show retired
          </label>
        )}
      </div>
      {items === null ? (
        <Skeleton rows={8} />
      ) : (
        cats.map((c) => {
          const inCat = visible.filter((t) => catOf(t) === c);
          const tops = childGroups(groups, c);
          const loose = inCat.filter((t) => !t.groupId || !groupIds.has(t.groupId));
          if (q && !inCat.length) return null;
          return (
            <div key={c} className="lib-cat">
              <div className="lib-cat-head">
                <h2>
                  {c} <span className="muted small">{inCat.length}</span>
                </h2>
                {admin && (
                  <div className="row">
                    <button className="small" onClick={() => setEdit({ name: '', category: c, parentId: '' })}>
                      <FolderPlus size={14} /> Section
                    </button>
                    <button className="small" onClick={() => nav(`/sections/new?${new URLSearchParams({ category: c })}`)}>
                      <Plus size={14} /> Subsection
                    </button>
                  </div>
                )}
              </div>
              {tops.map((g) => groupBlock(g, 0))}
              {loose.length > 0 && (
                <div className="lib-group">
                  <div className="lib-group-head">
                    <span className="muted">Not in a section</span>
                  </div>
                  <div className="lib-group-body">{cards(loose)}</div>
                </div>
              )}
              {!tops.length && !loose.length && <div className="muted small pad">Nothing here yet.</div>}
            </div>
          );
        })
      )}

      {edit && (
        <Modal title={edit.group ? 'Edit section' : 'New section'} onClose={() => setEdit(null)}>
          <div className="fields one">
            <div className="field">
              <label>Name (e.g. MET station)</label>
              <input autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && edit.name.trim() && void saveGroup()} />
            </div>
            <div className="field">
              <label>Category</label>
              <select value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value, parentId: '' })}>
                {categories.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Inside</label>
              <select value={edit.parentId} onChange={(e) => setEdit({ ...edit, parentId: e.target.value })}>
                <option value="">{edit.category} (top level)</option>
                {flatGroups(groups, edit.category)
                  .filter((x) => !edit.group || !descendantIds(groups, edit.group.groupId).has(x.group.groupId))
                  .map((x) => (
                    <option key={x.group.groupId} value={x.group.groupId}>
                      {'  '.repeat(x.depth)}
                      {x.group.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>
          <div className="row end">
            <button onClick={() => setEdit(null)}>Cancel</button>
            <button className="primary" disabled={!edit.name.trim()} onClick={() => void saveGroup()}>
              {edit.group ? 'Save' : 'Create section'}
            </button>
          </div>
        </Modal>
      )}

      {catEdit && (
        <Modal title="Categories" onClose={() => setCatEdit(null)}>
          <p className="muted small">Rename a category to move everything in it. A category can be removed only when it is empty. Use the arrows to set the order.</p>
          <div className="stack">
            {catEdit.list.map((c, i) => (
              <div key={i} className="row">
                <input
                  className="grow"
                  value={c.name}
                  onChange={(e) => setCatEdit({ ...catEdit, list: catEdit.list.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })}
                />
                <button className="icon" disabled={i === 0} onClick={() => setCatEdit({ ...catEdit, list: swap(catEdit.list, i, i - 1) })} title="Move up">
                  ↑
                </button>
                <button className="icon" disabled={i === catEdit.list.length - 1} onClick={() => setCatEdit({ ...catEdit, list: swap(catEdit.list, i, i + 1) })} title="Move down">
                  ↓
                </button>
                <button
                  className="icon"
                  title="Remove"
                  disabled={!!c.orig && ((counts.get(c.orig) ?? 0) > 0 || groups.some((g) => g.category === c.orig))}
                  onClick={() => setCatEdit({ ...catEdit, list: catEdit.list.filter((_, j) => j !== i) })}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            <div className="row">
              <input className="grow" placeholder="New category, e.g. Commissioning" value={catEdit.added} onChange={(e) => setCatEdit({ ...catEdit, added: e.target.value })} />
              <button
                disabled={!catEdit.added.trim() || catEdit.list.some((x) => x.name === catEdit.added.trim())}
                onClick={() => setCatEdit({ ...catEdit, list: [...catEdit.list, { name: catEdit.added.trim() }], added: '' })}
              >
                <Plus size={14} /> Add
              </button>
            </div>
          </div>
          <div className="row end">
            <button onClick={() => setCatEdit(null)}>Cancel</button>
            <button className="primary" onClick={() => void saveCats()}>
              Save categories
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

function swap<T>(list: T[], a: number, b: number): T[] {
  const n = [...list];
  [n[a], n[b]] = [n[b]!, n[a]!];
  return n;
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronRight, FolderPlus, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { LIBRARY_CATEGORIES, libraryCategory, type LibraryCategory, type SectionGroup, type TemplateMeta } from '@proposal/shared';
import { api, templateBytes } from '../api';
import { useSession } from '../App';
import { PdfThumb } from '../components/Thumb';
import { Modal, Skeleton, useToast } from '../ui';

/** Section library: category → section → subsections (each with its own versions). */
export function TemplatesPage() {
  const { me } = useSession();
  const admin = me.role === 'Admin';
  const nav = useNavigate();
  const toast = useToast();
  const [items, setItems] = useState<TemplateMeta[] | null>(null);
  const [groups, setGroups] = useState<SectionGroup[]>([]);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<LibraryCategory | ''>(() => (sessionStorage.getItem('lib-cat') as LibraryCategory) || '');
  const [showRetired, setShowRetired] = useState(false);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [edit, setEdit] = useState<{ group?: SectionGroup; name: string; category: LibraryCategory } | null>(null);

  const load = useCallback(() => {
    api.templates(admin).then((r) => setItems(r.items), (e: Error) => toast('error', e.message));
    api.groups().then((r) => setGroups(r.items), (e: Error) => toast('error', e.message));
  }, [admin, toast]);
  useEffect(load, [load]);

  const pick = (c: LibraryCategory | '') => {
    setCat(c);
    sessionStorage.setItem('lib-cat', c);
  };

  const match = (t: TemplateMeta) =>
    (showRetired || t.status !== 'retired') && `${t.templateId} ${t.title} ${t.category} ${t.owningTeam ?? ''}`.toLowerCase().includes(q.toLowerCase());
  const visible = (items ?? []).filter(match);
  const groupIds = useMemo(() => new Set(groups.map((g) => g.groupId)), [groups]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of visible) m.set(libraryCategory(t.category), (m.get(libraryCategory(t.category)) ?? 0) + 1);
    return m;
  }, [visible]);

  async function saveGroup() {
    if (!edit) return;
    try {
      if (edit.group) await api.updateGroup(edit.group.groupId, { name: edit.name, category: edit.category });
      else await api.createGroup({ name: edit.name, category: edit.category });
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

  const toggle = (k: string) => setClosed((s) => (s.has(k) ? (s.delete(k), new Set(s)) : new Set(s).add(k)));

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

  const block = (key: string, title: string, list: TemplateMeta[], g?: SectionGroup, c?: LibraryCategory) => {
    const open = !closed.has(key);
    return (
      <div key={key} className="lib-group">
        <div className="lib-group-head">
          <button className="link" onClick={() => toggle(key)}>
            {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />} <strong>{title}</strong> <span className="muted small">{list.length} subsection{list.length === 1 ? '' : 's'}</span>
          </button>
          {admin && (
            <div className="row">
              <button className="small" onClick={() => nav(`/sections/new?${new URLSearchParams({ ...(g ? { group: g.groupId } : {}), category: g?.category ?? c ?? '' })}`)}>
                <Plus size={14} /> Subsection
              </button>
              {g && (
                <>
                  <button className="icon" title="Rename or move" onClick={() => setEdit({ group: g, name: g.name, category: g.category })}>
                    <Pencil size={14} />
                  </button>
                  <button className="icon" title="Delete (empty sections only)" onClick={() => void removeGroup(g)}>
                    <Trash2 size={14} />
                  </button>
                </>
              )}
            </div>
          )}
        </div>
        {open && (list.length ? cards(list) : <div className="muted small pad">No subsections yet{admin ? ' — add one with “+ Subsection”.' : '.'}</div>)}
      </div>
    );
  };

  const cats = cat ? [cat] : LIBRARY_CATEGORIES.filter((c) => counts.get(c) || groups.some((g) => g.category === c) || !q);

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Section library</h1>
          <p className="muted">Categories hold sections (e.g. Design); sections hold subsections (MET, Remote albedometer, Meter…), and each subsection keeps its versions.</p>
        </div>
        {admin && (
          <button className="primary lg" onClick={() => setEdit({ name: '', category: cat || 'Engineering and Design' })}>
            <FolderPlus size={18} /> New section
          </button>
        )}
      </header>
      <div className="tabs-pills">
        <button className={cat === '' ? 'on' : ''} onClick={() => pick('')}>
          All <span className="count">{visible.length}</span>
        </button>
        {LIBRARY_CATEGORIES.map((c) => (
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
          const inCat = visible.filter((t) => libraryCategory(t.category) === c);
          const gs = groups.filter((g) => g.category === c).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
          const loose = inCat.filter((t) => !t.groupId || !groupIds.has(t.groupId));
          if (q && !inCat.length) return null;
          return (
            <div key={c} className="lib-cat">
              <div className="lib-cat-head">
                <h2>{c}</h2>
                {admin && (
                  <button className="small" onClick={() => setEdit({ name: '', category: c })}>
                    <FolderPlus size={14} /> Section
                  </button>
                )}
              </div>
              {gs.map((g) => {
                const list = inCat.filter((t) => t.groupId === g.groupId);
                return q && !list.length ? null : block(g.groupId, g.name, list, g);
              })}
              {(loose.length > 0 || (!gs.length && !q)) && block(`loose:${c}`, gs.length ? 'Not in a section' : 'Subsections', loose, undefined, c)}
            </div>
          );
        })
      )}

      {edit && (
        <Modal title={edit.group ? 'Edit section' : 'New section'} onClose={() => setEdit(null)}>
          <div className="fields one">
            <div className="field">
              <label>Name (e.g. Design)</label>
              <input autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && edit.name.trim() && void saveGroup()} />
            </div>
            <div className="field">
              <label>Category</label>
              <select value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value as LibraryCategory })}>
                {LIBRARY_CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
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
    </section>
  );
}

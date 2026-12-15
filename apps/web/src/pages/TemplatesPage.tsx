import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import type { TemplateMeta } from '@proposal/shared';
import { api, templateBytes } from '../api';
import { useSession } from '../App';
import { PdfThumb } from '../components/Thumb';
import { Skeleton, useToast } from '../ui';

/** All templates as cards; click one to open the page editor. */
export function TemplatesPage() {
  const { me } = useSession();
  const admin = me.role === 'Admin';
  const nav = useNavigate();
  const toast = useToast();
  const [items, setItems] = useState<TemplateMeta[] | null>(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [showRetired, setShowRetired] = useState(false);

  useEffect(() => {
    api.templates(admin).then((r) => setItems(r.items), (e: Error) => toast('error', e.message));
  }, [admin, toast]);

  const categories = useMemo(() => [...new Set((items ?? []).map((t) => t.category))].sort(), [items]);
  const shown = (items ?? []).filter(
    (t) =>
      (showRetired || t.status !== 'retired') &&
      (!category || t.category === category) &&
      `${t.templateId} ${t.title} ${t.category} ${t.owningTeam ?? ''}`.toLowerCase().includes(q.toLowerCase()),
  );

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Section library</h1>
          <p className="muted">Every approved section. Open one to see its pages, change them, set its bill of materials, or publish a new version. Templates are built from these sections.</p>
        </div>
        {admin && (
          <button className="primary lg" onClick={() => nav('/sections/new')}>
            <Plus size={18} /> New section
          </button>
        )}
      </header>
      <div className="filters">
        <div className="search">
          <Search size={16} />
          <input placeholder="Search sections" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        {admin && (
          <label className="check">
            <input type="checkbox" checked={showRetired} onChange={(e) => setShowRetired(e.target.checked)} /> Show retired
          </label>
        )}
      </div>
      {items === null ? (
        <Skeleton rows={8} />
      ) : (
        <div className="tpl-grid">
          {shown.map((t) => (
            <button key={t.templateId} className={`tpl-card ${t.status === 'retired' ? 'retired' : ''}`} onClick={() => nav(`/sections/${t.templateId}`)}>
              <PdfThumb cacheKey={`tpl|${t.templateId}@${t.latestVersion}`} load={() => templateBytes(t.templateId, t.latestVersion)} p={1} width={150} />
              <div className="tpl-meta">
                <div className="mono small">{t.templateId}</div>
                <div className="tpl-title">{t.title}</div>
                <div className="muted xsmall">
                  {t.docType === 'engineering' ? 'Engineering' : 'Text'} · {t.category} · {t.pageCount} p · v{t.latestVersion}
                  {t.status === 'retired' ? ' · retired' : ''}
                </div>
              </div>
            </button>
          ))}
          {!shown.length && <div className="empty">No sections match.</div>}
        </div>
      )}
    </section>
  );
}

import { useEffect, useState } from 'react';
import type { TemplateMeta } from '@proposal/shared';
import { api, templateBytes } from '../api';
import { useSession } from '../App';
import { PdfViewer } from '../components/PdfViewer';

export function TemplatesPage() {
  const { me } = useSession();
  const admin = me.role === 'Admin';
  const [items, setItems] = useState<TemplateMeta[]>([]);
  const [preview, setPreview] = useState<{ title: string; bytes: Uint8Array } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState({ templateId: '', title: '', category: 'design', kind: 'section', defaultOrder: '1000', owningTeam: 'Engineering' });
  const [file, setFile] = useState<File | null>(null);

  const load = () => api.templates(admin).then((r) => setItems(r.items), (e: Error) => setError(e.message));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function show(t: TemplateMeta) {
    setBusy(`Loading ${t.templateId}…`);
    try {
      setPreview({ title: `${t.templateId} v${t.latestVersion} — ${t.title}`, bytes: await templateBytes(t.templateId, t.latestVersion) });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function upload() {
    if (!file) return;
    setError(null);
    setBusy('Uploading…');
    try {
      const { uploadKey, url } = await api.templateUploadUrl();
      const put = await fetch(url, { method: 'PUT', body: file, headers: { 'content-type': 'application/pdf' } });
      if (!put.ok) throw new Error(`Upload failed (${put.status})`);
      setBusy('Registering template…');
      await api.registerTemplate({
        uploadKey,
        templateId: form.templateId.trim().toUpperCase(),
        title: form.title,
        category: form.category,
        kind: form.kind as TemplateMeta['kind'],
        owningTeam: form.owningTeam,
        defaultOrder: Number(form.defaultOrder),
      });
      setFile(null);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function toggle(t: TemplateMeta) {
    try {
      await api.updateTemplate(t.templateId, { status: t.status === 'retired' ? 'active' : 'retired' });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function edit(t: TemplateMeta) {
    setForm({ templateId: t.templateId, title: t.title, category: t.category, kind: t.kind, defaultOrder: String(t.defaultOrder), owningTeam: t.owningTeam ?? 'Engineering' });
  }

  return (
    <div className="templates">
      <section className="panel">
        <h1>Templates</h1>
        {error && <div className="error">{error}</div>}
        {busy && <div className="muted">{busy}</div>}
        <table className="grid">
          <thead>
            <tr>
              <th>ID</th>
              <th>Title</th>
              <th>Category</th>
              <th>Pages</th>
              <th>Version</th>
              <th>Order</th>
              {admin && <th />}
            </tr>
          </thead>
          <tbody>
            {items.map((t) => (
              <tr key={t.templateId} className={t.status === 'retired' ? 'retired' : ''}>
                <td>
                  <button className="link" onClick={() => void show(t)}>
                    {t.templateId}
                  </button>
                </td>
                <td>{t.title}</td>
                <td>
                  {t.category} · {t.kind}
                </td>
                <td>{t.pageCount}</td>
                <td>v{t.latestVersion}</td>
                <td>{t.defaultOrder}</td>
                {admin && (
                  <td className="row">
                    <button className="small" onClick={() => edit(t)}>
                      New version
                    </button>
                    <button className="small" onClick={() => void toggle(t)}>
                      {t.status === 'retired' ? 'Restore' : 'Retire'}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>

        {admin && (
          <div className="card">
            <h3>Upload template or new version</h3>
            <div className="fields">
              {(['templateId', 'title', 'category', 'owningTeam', 'defaultOrder'] as const).map((k) => (
                <div className="field" key={k}>
                  <label>{{ templateId: 'Template ID (e.g. SDD-08-TRUESCADA)', title: 'Title', category: 'Category', owningTeam: 'Owning team', defaultOrder: 'Default order' }[k]}</label>
                  <input value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                </div>
              ))}
              <div className="field">
                <label>Kind</label>
                <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                  <option value="section">Section</option>
                  <option value="component">Component (design + BOM, phase 2)</option>
                </select>
              </div>
              <div className="field">
                <label>PDF file</label>
                <input type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </div>
            </div>
            <button className="primary" disabled={!file || !form.templateId || !form.title || !!busy} onClick={() => void upload()}>
              Upload
            </button>
          </div>
        )}
      </section>
      <section className="panel preview">
        <h3>{preview?.title ?? 'Click a template to preview it'}</h3>
        <PdfViewer data={preview?.bytes ?? null} />
      </section>
    </div>
  );
}

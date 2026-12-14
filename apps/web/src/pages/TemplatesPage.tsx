import { useEffect, useState } from 'react';
import type { Condition, ProposalTemplate, TemplateMeta } from '@proposal/shared';
import { api, templateBytes } from '../api';
import { useSession } from '../App';
import { ConditionEditor } from '../components/ConditionEditor';
import { PdfViewer } from '../components/PdfViewer';

type Mode = 'update' | 'new';

export function TemplatesPage() {
  const { me } = useSession();
  const admin = me.role === 'Admin';
  const [items, setItems] = useState<TemplateMeta[]>([]);
  const [sets, setSets] = useState<ProposalTemplate[]>([]);
  const [preview, setPreview] = useState<{ title: string; bytes: Uint8Array } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('update');
  const [target, setTarget] = useState('');
  const [form, setForm] = useState({ templateId: '', title: '', category: 'design', kind: 'section', defaultOrder: '1000', owningTeam: 'Engineering' });
  const [file, setFile] = useState<File | null>(null);
  const [linkOn, setLinkOn] = useState(false);
  const [link, setLink] = useState<{ templateSetId: string; match: 'all' | 'any' | 'always'; conditions: Condition[]; pages: string; description: string }>({
    templateSetId: '',
    match: 'all',
    conditions: [],
    pages: '',
    description: '',
  });

  const load = () => api.templates(admin).then((r) => setItems(r.items), (e: Error) => setError(e.message));
  useEffect(() => {
    void load();
    api.proposalTemplates().then(
      (r) => {
        setSets(r.items);
        setLink((l) => ({ ...l, templateSetId: l.templateSetId || r.items[0]?.templateSetId || '' }));
      },
      () => undefined,
    );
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
    setOk(null);
    setBusy('Uploading…');
    try {
      const { uploadKey, url } = await api.templateUploadUrl();
      const put = await fetch(url, { method: 'PUT', body: file, headers: { 'content-type': 'application/pdf' } });
      if (!put.ok) throw new Error(`Upload failed (${put.status})`);
      setBusy('Registering…');
      const existing = items.find((t) => t.templateId === target);
      const body =
        mode === 'update'
          ? { uploadKey, mode, templateId: target, title: existing?.title ?? target }
          : {
              uploadKey,
              mode,
              templateId: form.templateId.trim().toUpperCase(),
              title: form.title,
              category: form.category,
              kind: form.kind as TemplateMeta['kind'],
              owningTeam: form.owningTeam,
              defaultOrder: Number(form.defaultOrder),
            };
      const r = await api.registerTemplate({
        ...body,
        ...(linkOn && link.templateSetId
          ? { link: { templateSetId: link.templateSetId, match: link.match, conditions: link.conditions, pages: link.pages, description: link.description } }
          : {}),
      });
      setOk(
        `${r.template.templateId} is now v${r.template.latestVersion} (${r.template.pageCount} pages).` +
          (r.linkedRule ? ` Linked to the intake form with rule ${r.linkedRule.id}.` : '') +
          (mode === 'update' ? ' Proposals using an older version show “use newer” on their page layout.' : ''),
      );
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

  const ready = file && (mode === 'update' ? !!target : !!form.templateId && !!form.title);

  return (
    <div className="templates">
      <section className="panel">
        <h1>Template library</h1>
        {error && <div className="error">{error}</div>}
        {ok && <div className="ok-box">{ok}</div>}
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
                    <button
                      className="small"
                      onClick={() => {
                        setMode('update');
                        setTarget(t.templateId);
                      }}
                    >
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
            <h3>Upload a document</h3>
            <div className="row wrap">
              <label className="check">
                <input type="radio" checked={mode === 'update'} onChange={() => setMode('update')} /> Update an existing template (new version)
              </label>
              <label className="check">
                <input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} /> Create a new template
              </label>
            </div>
            <div className="fields">
              {mode === 'update' ? (
                <div className="field">
                  <label>Template to update</label>
                  <select value={target} onChange={(e) => setTarget(e.target.value)}>
                    <option value="">Choose…</option>
                    {items.map((t) => (
                      <option key={t.templateId} value={t.templateId}>
                        {t.templateId} — {t.title} (v{t.latestVersion})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <>
                  {(['templateId', 'title', 'category', 'owningTeam', 'defaultOrder'] as const).map((k) => (
                    <div className="field" key={k}>
                      <label>
                        {
                          {
                            templateId: 'Template ID (e.g. SDD-13-NERC-CIP)',
                            title: 'Title',
                            category: 'Category (design, drawing, control narrative, HMI, spares…)',
                            owningTeam: 'Owning team',
                            defaultOrder: 'Position in proposals (lower = earlier)',
                          }[k]
                        }
                      </label>
                      <input value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                    </div>
                  ))}
                  <div className="field">
                    <label>Kind</label>
                    <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                      <option value="section">Section</option>
                      <option value="component">Component (design + BOM, later phase)</option>
                    </select>
                  </div>
                </>
              )}
              <div className="field">
                <label>PDF file</label>
                <input type="file" accept="application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </div>
            </div>

            <label className="check mt">
              <input type="checkbox" checked={linkOn} onChange={(e) => setLinkOn(e.target.checked)} /> Link to the intake form (add a selection rule)
            </label>
            {linkOn && (
              <div className="card inset">
                <div className="fields">
                  <div className="field">
                    <label>Proposal template</label>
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
                  <div className="field">
                    <label>Rule description (optional)</label>
                    <input value={link.description} onChange={(e) => setLink({ ...link, description: e.target.value })} />
                  </div>
                </div>
                {link.match !== 'always' && <ConditionEditor value={link.conditions} onChange={(c) => setLink({ ...link, conditions: c })} />}
                <div className="muted small">
                  {mode === 'update' ? 'Replaces any earlier link rule for this template in that proposal template.' : 'Creates rule R-<template ID>. You can edit it later under Proposal templates.'}
                </div>
              </div>
            )}
            <button className="primary mt" disabled={!ready || !!busy} onClick={() => void upload()}>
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

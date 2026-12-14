import { useEffect, useMemo, useRef, useState } from 'react';
import { makeCoverPage, mergeSections, renumber, type SectionRef, type TemplateMeta } from '@proposal/shared';
import { api, templateBytes } from '../api';
import { PdfViewer, type PageLabel, type PdfViewerHandle } from '../components/PdfViewer';
import type { ProposalCtx } from './ProposalPage';
import { getConfig } from '../config';

/** Above this size the browser preview is skipped in favour of a server compile. */
const BROWSER_MERGE_LIMIT = 150 * 1024 * 1024;

export function AssemblyBoard({ ctx }: { ctx: ProposalCtx }) {
  const [templates, setTemplates] = useState<TemplateMeta[]>([]);
  const [sections, setSections] = useState<SectionRef[]>(ctx.proposal.sections);
  const [includeCover, setIncludeCover] = useState(ctx.proposal.includeGeneratedCover);
  const [missing, setMissing] = useState<{ templateId: string; ruleIds: string[] }[]>([]);
  const [intakeErrors, setIntakeErrors] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ bytes: Uint8Array; labels: PageLabel[]; title: string } | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const viewer = useRef<PdfViewerHandle>(null);

  useEffect(() => {
    api.templates().then((r) => setTemplates(r.items), ctx.handleError);
  }, [ctx.handleError]);

  useEffect(() => {
    setSections(ctx.proposal.sections);
    setIncludeCover(ctx.proposal.includeGeneratedCover);
    setDirty(false);
  }, [ctx.proposal.sections, ctx.proposal.includeGeneratedCover]);

  const byId = useMemo(() => new Map(templates.map((t) => [t.templateId, t])), [templates]);
  const selectedIds = new Set(sections.map((s) => s.templateId));
  const library = templates.filter(
    (t) => !selectedIds.has(t.templateId) && `${t.templateId} ${t.title} ${t.category}`.toLowerCase().includes(filter.toLowerCase()),
  );
  const totalPages = sections.reduce((n, s) => n + (byId.get(s.templateId)?.pageCount ?? 0), 0) + (includeCover ? 1 : 0);

  function update(next: SectionRef[]) {
    setSections(renumber(next));
    setDirty(true);
  }

  async function runRules() {
    setBusy('Running selection rules…');
    try {
      const r = await api.selection(ctx.proposal.proposalId);
      update(r.sections);
      setMissing(r.missing);
      setIntakeErrors(r.intakeErrors.map((e) => e.message));
    } catch (e) {
      ctx.handleError(e);
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy('Saving sections…');
    try {
      const r = await api.saveSections(ctx.proposal.proposalId, sections, includeCover, ctx.proposal.lockVersion);
      ctx.setProposal(r.proposal);
      setDirty(false);
    } catch (e) {
      ctx.handleError(e);
    } finally {
      setBusy(null);
    }
  }

  async function combinePreview() {
    setBusy(`Combining ${sections.length} sections in the browser…`);
    try {
      const inputs = await Promise.all(sections.map(async (s) => ({ templateId: s.templateId, bytes: await templateBytes(s.templateId, s.templateVersion) })));
      const size = inputs.reduce((n, i) => n + i.bytes.byteLength, 0);
      if (size > BROWSER_MERGE_LIMIT) {
        setBusy(null);
        alert('This proposal is too large to combine in the browser. Use Compile on the next tab.');
        return;
      }
      const cover = includeCover
        ? await makeCoverPage(ctx.answers, {
            number: ctx.proposal.number,
            version: ctx.proposal.currentVersion + 1,
            date: new Date().toISOString().slice(0, 10),
            companyName: getConfig().companyName,
          })
        : undefined;
      const out = await mergeSections(inputs, { cover });
      setPreview({
        bytes: out.bytes,
        title: 'Combined preview',
        labels: out.sectionPages.map((sp) => ({ from: sp.from, to: sp.to, label: sp.templateId === 'GENERATED-COVER' ? 'Generated cover' : `${sp.templateId} v${sections.find((s) => s.templateId === sp.templateId)?.templateVersion ?? ''}` })),
      });
    } catch (e) {
      ctx.handleError(e);
    } finally {
      setBusy(null);
    }
  }

  async function previewTemplate(t: TemplateMeta, version = t.latestVersion) {
    setBusy(`Loading ${t.templateId}…`);
    try {
      const bytes = await templateBytes(t.templateId, version);
      setPreview({ bytes, title: `${t.templateId} v${version} — ${t.title}`, labels: [{ from: 1, to: t.pageCount ?? 9999, label: `${t.templateId} v${version}` }] });
    } catch (e) {
      ctx.handleError(e);
    } finally {
      setBusy(null);
    }
  }

  function jumpTo(templateId: string) {
    const l = preview?.labels.find((x) => x.label.startsWith(`${templateId} `));
    if (l && preview?.title === 'Combined preview') viewer.current?.scrollToPage(l.from);
    else {
      const t = byId.get(templateId);
      if (t) void previewTemplate(t, sections.find((s) => s.templateId === templateId)?.templateVersion);
    }
  }

  function move(from: number, to: number) {
    if (to < 0 || to >= sections.length || from === to) return;
    const next = [...sections];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    update(next);
  }

  return (
    <div className="assembly">
      <aside className="panel library">
        <h3>Template library</h3>
        <input placeholder="Filter templates" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <ul>
          {library.map((t) => (
            <li key={t.templateId} className="tpl">
              <button className="link" onClick={() => void previewTemplate(t)} title="Preview">
                <strong>{t.templateId}</strong>
              </button>
              <div className="muted small">
                {t.title} · {t.pageCount ?? '?'} p · v{t.latestVersion}
              </div>
              {ctx.canEdit && (
                <button
                  className="small"
                  onClick={() => update([...sections, { templateId: t.templateId, templateVersion: t.latestVersion, order: 0, source: 'manual' }])}
                >
                  Add
                </button>
              )}
            </li>
          ))}
          {!library.length && <li className="muted small">No other templates.</li>}
        </ul>
      </aside>

      <section className="panel sections">
        <div className="toolbar">
          <h3>
            Proposal sections <span className="muted">({sections.length} · {totalPages} pages)</span>
          </h3>
        </div>
        <div className="row wrap">
          <button onClick={() => void runRules()} disabled={!ctx.canEdit || !!busy}>
            Select from intake rules
          </button>
          <button onClick={() => void combinePreview()} disabled={!sections.length || !!busy}>
            Combine preview
          </button>
          <button className="primary" onClick={() => void save()} disabled={!ctx.canEdit || !dirty || !!busy}>
            Save sections
          </button>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={includeCover}
            disabled={!ctx.canEdit}
            onChange={(e) => {
              setIncludeCover(e.target.checked);
              setDirty(true);
            }}
          />
          Add generated cover page from intake
        </label>
        {busy && <div className="muted">{busy}</div>}
        {intakeErrors.length > 0 && <div className="warn-box">Intake incomplete: {intakeErrors.slice(0, 3).join('; ')}{intakeErrors.length > 3 ? '…' : ''}</div>}
        {missing.length > 0 && (
          <div className="warn-box">
            Rules asked for templates not in the library yet: {missing.map((m) => `${m.templateId} (${m.ruleIds.join(', ')})`).join(', ')}
          </div>
        )}
        <ol className="section-list">
          {sections.map((s, i) => {
            const t = byId.get(s.templateId);
            const newer = t && t.latestVersion > s.templateVersion;
            return (
              <li
                key={s.templateId}
                draggable={ctx.canEdit}
                onDragStart={() => setDragIndex(i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragIndex !== null) move(dragIndex, i);
                  setDragIndex(null);
                }}
                className={dragIndex === i ? 'dragging' : ''}
              >
                <div className="sec-main" onClick={() => jumpTo(s.templateId)}>
                  <strong>{s.templateId}</strong> <span className="muted">v{s.templateVersion}</span>
                  <div className="small">{t?.title ?? 'Unknown template'}</div>
                  <div className="small muted">
                    {t?.pageCount ?? '?'} pages · {s.source === 'rule' ? `rule ${s.ruleIds?.join(', ')}` : 'added manually'}
                    {newer && (
                      <button
                        className="link small"
                        onClick={(e) => {
                          e.stopPropagation();
                          update(sections.map((x) => (x.templateId === s.templateId ? { ...x, templateVersion: t!.latestVersion } : x)));
                        }}
                      >
                        {' '}
                        · newer v{t!.latestVersion} available — use it
                      </button>
                    )}
                  </div>
                </div>
                {ctx.canEdit && (
                  <div className="sec-actions">
                    <button className="small" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label="Move up">
                      ↑
                    </button>
                    <button className="small" onClick={() => move(i, i + 1)} disabled={i === sections.length - 1} aria-label="Move down">
                      ↓
                    </button>
                    <button className="small" onClick={() => update(sections.filter((x) => x.templateId !== s.templateId))} aria-label="Remove">
                      ✕
                    </button>
                  </div>
                )}
              </li>
            );
          })}
          {!sections.length && <li className="muted">No sections yet. Use “Select from intake rules” or add from the library.</li>}
        </ol>
      </section>

      <section className="panel preview">
        <h3>{preview?.title ?? 'Preview'}</h3>
        <PdfViewer ref={viewer} data={preview?.bytes ?? null} labels={preview?.labels} />
      </section>
    </div>
  );
}

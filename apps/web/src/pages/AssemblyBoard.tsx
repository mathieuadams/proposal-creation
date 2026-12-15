import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APPENDIX_PREFIX,
  groupBlocks,
  makeFrontMatter,
  mergePages,
  upgradeSource,
  aggregateBom,
  bomCsv,
  bomMarkdown,
  renderTextDoc,
  type BomSection,
  type BomPlacement,
  type ProductTemplate,
  type AppendixDoc,
  type PageRef,
  type TemplateMeta,
} from '@proposal/shared';
import { api, sourceBytes } from '../api';
import { getConfig } from '../config';
import { Modal, useToast } from '../ui';
import { downloadText } from '../components/BomEditor';
import { bomFileName, bomHeading, bomSectionsFor, clearBomCache, downloadBomWorkbook } from '../bomBundle';
import { ChevronDown, ChevronUp, GripVertical } from 'lucide-react';
import { PdfViewer, type PageLabel, type PdfViewerHandle } from '../components/PdfViewer';
import { Thumb } from '../components/Thumb';
import type { ProposalCtx } from './ProposalPage';

const BROWSER_MERGE_LIMIT = 150 * 1024 * 1024;
type Drag = { kind: 'layout'; index: number } | { kind: 'new'; pages: PageRef[] } | { kind: 'block'; from: number; to: number };

export function AssemblyBoard({ ctx }: { ctx: ProposalCtx }) {
  const proposalId = ctx.proposal.proposalId;
  const [templates, setTemplates] = useState<TemplateMeta[]>([]);
  const [docs, setDocs] = useState<AppendixDoc[]>([]);
  const [layout, setLayout] = useState<PageRef[]>(ctx.proposal.pages ?? []);
  const [includeCover, setIncludeCover] = useState(ctx.proposal.includeGeneratedCover);
  const [includeToc, setIncludeToc] = useState(ctx.proposal.includeToc ?? false);
  const [combinedBom, setCombinedBom] = useState<BomPlacement>(ctx.proposal.combinedBom ?? 'none');
  const [showBom, setShowBom] = useState(false);
  const [products, setProducts] = useState<ProductTemplate[]>([]);
  const [productId, setProductId] = useState(ctx.proposal.productTemplateId ?? '');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<{ pages: PageRef[]; summary: string } | null>(null);
  const [preview, setPreview] = useState<{ bytes: Uint8Array; labels: PageLabel[]; title: string } | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [editor, setEditor] = useState<{ doc?: AppendixDoc; title: string; text: string } | null>(null);
  const drag = useRef<Drag | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const viewer = useRef<PdfViewerHandle>(null);
  const toast = useToast();

  const loadDocs = useCallback(() => api.appendix(proposalId).then((r) => setDocs(r.items), ctx.handleError), [proposalId, ctx.handleError]);

  useEffect(() => {
    clearBomCache(); // pick up the latest BOM quantity settings of each section
    api.templates().then((r) => setTemplates(r.items), ctx.handleError);
    api.products().then((r) => setProducts(r.items), () => undefined);
    void loadDocs();
  }, [ctx.handleError, loadDocs]);

  const [projectNumber, setProjectNumber] = useState(ctx.proposal.projectNumber ?? '');
  const projectInput = useRef<HTMLInputElement>(null);
  useEffect(() => setProjectNumber(ctx.proposal.projectNumber ?? ''), [ctx.proposal.projectNumber]);
  async function saveProjectNumber() {
    const v = projectNumber.trim();
    if (v === (ctx.proposal.projectNumber ?? '')) return;
    try {
      const r = await api.setProjectNumber(proposalId, v, ctx.proposal.lockVersion);
      ctx.setProposal(r.proposal);
    } catch (e) {
      ctx.handleError(e);
    }
  }
  function excel() {
    const pn = projectNumber.trim();
    if (!pn) {
      toast('error', 'Enter the project number first — it names the BOM file');
      projectInput.current?.focus();
      return;
    }
    const p = { ...ctx.proposal, projectNumber: pn };
    downloadBomWorkbook(bomFileName(p), bomHeading(p), bomSections, bomRows);
  }

  // Reset only when the saved layout itself changes (not on other proposal updates such as the project number).
  const savedLayoutKey = JSON.stringify([ctx.proposal.pages ?? [], ctx.proposal.includeGeneratedCover, ctx.proposal.includeToc ?? false, ctx.proposal.combinedBom ?? 'none']);
  useEffect(() => {
    setLayout(ctx.proposal.pages ?? []);
    setIncludeCover(ctx.proposal.includeGeneratedCover);
    setIncludeToc(ctx.proposal.includeToc ?? false);
    setCombinedBom(ctx.proposal.combinedBom ?? 'none');
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedLayoutKey]);

  const tplById = useMemo(() => new Map(templates.map((t) => [t.templateId, t])), [templates]);
  const docById = useMemo(() => new Map(docs.map((d) => [`${APPENDIX_PREFIX}${d.docId}`, d])), [docs]);
  const title = (src: string) => (src.startsWith(APPENDIX_PREFIX) ? `Appendix: ${docById.get(src)?.title ?? src}` : `${src} — ${tplById.get(src)?.title ?? ''}`);
  const latest = (src: string) => (src.startsWith(APPENDIX_PREFIX) ? docById.get(src)?.version : tplById.get(src)?.latestVersion);
  const blocks = useMemo(() => groupBlocks(layout), [layout]);

  // Bills of materials of the engineering sections in this layout, multiplied by the intake counts.
  const [bomSections, setBomSections] = useState<BomSection[]>([]);
  useEffect(() => {
    let cancelled = false;
    bomSectionsFor(layout, ctx.answers, tplById).then(
      (x) => !cancelled && setBomSections(x),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [layout, ctx.answers, tplById]);
  const bomRows = useMemo(() => aggregateBom(bomSections), [bomSections]);

  /** Replace library pages with a template's sections (latest versions); appendix pages are kept. */
  function applyProduct(id: string) {
    const t = products.find((x) => x.productTemplateId === id);
    if (!t) return;
    if (layout.some((x) => !x.src.startsWith(APPENDIX_PREFIX)) && !confirm(`Replace the current section pages with “${t.name}”? Appendix documents are kept.`)) return;
    const pages: PageRef[] = [];
    for (const s of t.sections) {
      const meta = tplById.get(s.templateId);
      if (!meta) continue;
      const n = meta.pageCount ?? 0;
      for (const p of s.pages ?? Array.from({ length: n }, (_, i) => i + 1)) if (p <= n) pages.push({ src: s.templateId, v: meta.latestVersion, p, r: `template ${t.productTemplateId}` });
    }
    setProductId(id);
    if (t.combinedBom) setCombinedBom(t.combinedBom);
    change([...pages, ...layout.filter((x) => x.src.startsWith(APPENDIX_PREFIX))]);
  }

  function change(next: PageRef[]) {
    setLayout(next);
    setDirty(true);
  }

  const pageKey = (x: { src: string; p: number }) => `${x.src}#${x.p}`;

  /** Drop pages already in the proposal: each page of a section can appear only once. */
  function onlyNew(pages: PageRef[]): PageRef[] {
    const have = new Set(layout.map(pageKey));
    const fresh = pages.filter((x) => !have.has(pageKey(x)));
    if (!fresh.length) toast('error', 'Already in the proposal — each section and page can be added only once');
    else if (fresh.length < pages.length) toast('ok', `Added ${fresh.length} page(s); the others were already in the proposal`);
    return fresh;
  }

  function insertAt(index: number, pages: PageRef[]) {
    const fresh = onlyNew(pages);
    if (fresh.length) change([...layout.slice(0, index), ...fresh, ...layout.slice(index)]);
  }

  /** Add pages where they belong: library sections by their position order, appendix documents at the end. */
  function add(pages: PageRef[]) {
    const fresh = onlyNew(pages);
    if (!fresh.length) return;
    const src = fresh[0]!.src;
    const order = tplById.get(src)?.defaultOrder;
    let at = layout.length;
    if (order !== undefined) {
      const firstAfter = layout.findIndex((x) => {
        if (x.src === src) return false;
        if (x.src.startsWith(APPENDIX_PREFIX)) return true;
        const o = tplById.get(x.src)?.defaultOrder;
        return o !== undefined && o > order;
      });
      const lastSame = layout.map((x) => x.src).lastIndexOf(src);
      at = lastSame >= 0 ? lastSame + 1 : firstAfter >= 0 ? firstAfter : layout.length;
    }
    change([...layout.slice(0, at), ...fresh, ...layout.slice(at)]);
  }

  /** Move a whole section (a run of pages) so it starts at `target`. */
  function moveBlock(from: number, to: number, target: number) {
    if (target >= from && target <= to + 1) return;
    const run = layout.slice(from, to + 1);
    const rest = [...layout.slice(0, from), ...layout.slice(to + 1)];
    const at = target > to ? target - run.length : target;
    change([...rest.slice(0, at), ...run, ...rest.slice(at)]);
  }

  function onDrop(target: number) {
    const d = drag.current;
    drag.current = null;
    setDropAt(null);
    if (!d || !ctx.canEdit) return;
    if (d.kind === 'new') return insertAt(target, d.pages);
    if (d.kind === 'block') return moveBlock(d.from, d.to, target);
    if (d.index === target || d.index + 1 === target) return;
    const next = [...layout];
    const [item] = next.splice(d.index, 1);
    next.splice(target > d.index ? target - 1 : target, 0, item!);
    change(next);
  }

  const templatePages = (t: TemplateMeta): PageRef[] =>
    Array.from({ length: t.pageCount ?? 0 }, (_, i) => ({ src: t.templateId, v: t.latestVersion, p: i + 1, r: 'manual' }));
  const docPages = (d: AppendixDoc): PageRef[] =>
    Array.from({ length: d.pageCount }, (_, i) => ({ src: `${APPENDIX_PREFIX}${d.docId}`, v: d.version, p: i + 1, r: 'manual' }));

  /** Move every page of a source to its newest version, dropping pages that no longer exist. */
  /** Page counts of every version of a source, so a whole-template run can grow with the new version. */
  async function versionCounts(src: string): Promise<Map<number, number>> {
    if (src.startsWith(APPENDIX_PREFIX)) {
      const d = docById.get(src) as (AppendixDoc & { versions?: Record<string, number> }) | undefined;
      return new Map(Object.entries(d?.versions ?? {}).map(([k, n]) => [Number(k), n]));
    }
    const r = await api.template(src);
    return new Map(r.versions.map((x) => [x.version, x.pageCount]));
  }

  async function upgradeAll(srcs: string[]) {
    try {
      let next = layout;
      for (const src of srcs) {
        const v = latest(src);
        const counts = await versionCounts(src);
        const n = v ? counts.get(v) : undefined;
        if (!v || !n) continue;
        next = upgradeSource(next, src, v, n, (old) => counts.get(old));
      }
      change(next);
    } catch (e) {
      ctx.handleError(e);
    }
  }

  const upgrade = (src: string) => void upgradeAll([src]);
  const outdated = [...new Set(layout.filter((x) => (latest(x.src) ?? x.v) > x.v).map((x) => x.src))];

  async function runRules() {
    setBusy('Applying the intake form rules…');
    try {
      const r = await api.selection(proposalId);
      const parts = [
        r.diff.added.length ? `adds ${r.diff.added.join(', ')}` : '',
        r.diff.removed.length ? `removes ${r.diff.removed.join(', ')}` : '',
        r.diff.changed.length ? `changes pages of ${r.diff.changed.join(', ')}` : '',
      ].filter(Boolean);
      const extra = [
        r.missing.length ? `Not in the library yet: ${r.missing.map((m) => m.templateId).join(', ')}.` : '',
        r.intakeErrors.length ? `Intake incomplete (${r.intakeErrors.length} required fields).` : '',
      ].filter(Boolean);
      if (!parts.length && layout.length) setNotice(`The form already matches the layout. ${extra.join(' ')}`);
      else setPending({ pages: r.pages, summary: `${parts.join('; ') || `builds ${r.pages.length} pages`}. ${extra.join(' ')}` });
    } catch (e) {
      ctx.handleError(e);
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    setBusy('Saving layout…');
    try {
      const seen = new Set<string>();
      const unique = layout.filter((x) => (seen.has(pageKey(x)) ? false : (seen.add(pageKey(x)), true)));
      if (unique.length < layout.length) toast('ok', `Removed ${layout.length - unique.length} duplicate page(s)`);
      const r = await api.savePages(proposalId, unique, includeCover, ctx.proposal.lockVersion, { combinedBom, includeToc, productTemplateId: productId || undefined });
      ctx.setProposal(r.proposal);
      setDirty(false);
    } catch (e) {
      ctx.handleError(e);
    } finally {
      setBusy(null);
    }
  }

  async function combine() {
    setBusy(`Combining ${layout.length} pages in the browser…`);
    try {
      const keysNeeded = [...new Set(layout.map((x) => `${x.src}@${x.v}`))];
      const sources = new Map<string, Uint8Array>();
      let size = 0;
      for (const k of keysNeeded) {
        const at = k.lastIndexOf('@');
        const b = await sourceBytes(proposalId, k.slice(0, at), Number(k.slice(at + 1)));
        size += b.byteLength;
        sources.set(k, b);
      }
      if (size > BROWSER_MERGE_LIMIT) {
        setNotice('This proposal is too large to combine in the browser. Use Compile on the next tab.');
        return;
      }
      let full = layout;
      if (combinedBom !== 'none' && bomRows.length) {
        const doc = await renderTextDoc(bomMarkdown(bomRows, 'Combined bill of materials', bomSections), 'Combined bill of materials');
        sources.set('COMBINED-BOM@1', doc.bytes);
        const bp = Array.from({ length: doc.pageCount }, (_, i) => ({ src: 'COMBINED-BOM', v: 1, p: i + 1 }));
        full = combinedBom === 'top' ? [...bp, ...layout] : [...layout, ...bp];
      }
      const front = await makeFrontMatter(
        full,
        (src) => (src === 'COMBINED-BOM' ? 'Combined bill of materials' : src.startsWith(APPENDIX_PREFIX) ? `Appendix - ${docById.get(src)?.title ?? 'document'}` : tplById.get(src)?.title ?? src),
        {
          ...(includeCover
            ? {
                cover: {
                  intake: ctx.answers,
                  meta: {
                    number: ctx.proposal.number,
                    version: ctx.proposal.currentVersion + 1,
                    date: new Date().toISOString().slice(0, 10),
                    companyName: getConfig().companyName,
                    customer: ctx.proposal.clientName,
                    projectName: ctx.proposal.projectName || String(ctx.answers.projectName ?? ''),
                    projectNumber: ctx.proposal.projectNumber,
                  },
                },
              }
            : {}),
          toc: includeToc,
        },
      );
      const out = await mergePages(sources, full, { cover: front.bytes });
      const off = front.pageCount;
      setPreview({
        bytes: out.bytes,
        title: 'Combined preview',
        labels: [
          ...(includeCover ? [{ from: 1, to: 1, label: 'Generated cover' }] : []),
          ...(includeToc && off > (includeCover ? 1 : 0) ? [{ from: includeCover ? 2 : 1, to: off, label: 'Table of contents' }] : []),
          ...groupBlocks(full, off).map((b) => ({
            from: b.from,
            to: b.to,
            label: b.src === 'COMBINED-BOM' ? 'Combined BOM' : `${b.src.startsWith(APPENDIX_PREFIX) ? 'Appendix' : b.src} v${b.v}`,
          })),
        ],
      });
    } catch (e) {
      ctx.handleError(e);
    } finally {
      setBusy(null);
    }
  }

  async function showSource(src: string, v: number, page?: number) {
    try {
      const bytes = await sourceBytes(proposalId, src, v);
      setPreview({ bytes, title: `${title(src)} v${v}`, labels: [] });
      if (page) setTimeout(() => viewer.current?.scrollToPage(page), 300);
    } catch (e) {
      ctx.handleError(e);
    }
  }

  async function uploadPdf(file: File, docTitle: string, existing?: AppendixDoc) {
    setBusy('Uploading…');
    try {
      const { uploadKey, url } = await api.appendixUploadUrl(proposalId);
      const put = await fetch(url, { method: 'PUT', body: file, headers: { 'content-type': 'application/pdf' } });
      if (!put.ok) throw new Error(`Upload failed (${put.status})`);
      if (existing) await api.updateAppendix(proposalId, existing.docId, { uploadKey, expectedVersion: existing.version });
      else {
        const { doc } = await api.createAppendix(proposalId, { kind: 'upload', title: docTitle, uploadKey });
        add(docPages(doc));
      }
      await loadDocs();
    } catch (e) {
      ctx.handleError(e);
    } finally {
      setBusy(null);
    }
  }

  async function saveText() {
    if (!editor) return;
    setBusy('Saving text page…');
    try {
      if (editor.doc) await api.updateAppendix(proposalId, editor.doc.docId, { title: editor.title, text: editor.text, expectedVersion: editor.doc.version });
      else {
        const { doc } = await api.createAppendix(proposalId, { kind: 'text', title: editor.title, text: editor.text });
        add(docPages(doc));
      }
      setEditor(null);
      await loadDocs();
    } catch (e) {
      ctx.handleError(e);
    } finally {
      setBusy(null);
    }
  }

  const libraryShown = templates.filter((t) => `${t.templateId} ${t.title} ${t.category}`.toLowerCase().includes(filter.toLowerCase()));
  const usedSources = new Set(layout.map((x) => x.src));

  return (
    <div className="assembly">
      <aside className="panel library">
        <h3>Template library</h3>
        <input placeholder="Filter templates" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <ul>
          {libraryShown.map((t) => (
            <li key={t.templateId} className="tpl">
              <div className="row between">
                <button className="link" onClick={() => setExpanded(expanded === t.templateId ? null : t.templateId)}>
                  {expanded === t.templateId ? '▾' : '▸'} <strong>{t.templateId}</strong>
                </button>
                {ctx.canEdit && (
                  <button
                    className="small"
                    draggable
                    onDragStart={() => (drag.current = { kind: 'new', pages: templatePages(t) })}
                    onClick={() => add(templatePages(t))}
                    disabled={templatePages(t).every((x) => layout.some((y) => y.src === x.src && y.p === x.p))}
                    title="Add every page (or drag into the layout)"
                  >
                    + all
                  </button>
                )}
              </div>
              <div className="muted small">
                {t.title} · {t.pageCount ?? '?'} p · v{t.latestVersion}
                {usedSources.has(t.templateId) ? ' · in use' : ''}
              </div>
              {expanded === t.templateId && (
                <div className="mini-grid">
                  {templatePages(t).map((pg) => (
                    <div
                      key={pg.p}
                      className="mini"
                      draggable={ctx.canEdit}
                      onDragStart={() => (drag.current = { kind: 'new', pages: [pg] })}
                      title={`Page ${pg.p} — drag into the layout or click to add`}
                    >
                      <div onClick={() => void showSource(t.templateId, t.latestVersion, pg.p)}>
                        <Thumb proposalId={proposalId} src={pg.src} v={pg.v} p={pg.p} width={70} />
                      </div>
                      <div className="row between small">
                        <span>p. {pg.p}</span>
                        {ctx.canEdit && (
                          <button className="link small" disabled={layout.some((y) => y.src === pg.src && y.p === pg.p)} onClick={() => add([pg])}>
                            +
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>

        <h3 className="mt">Appendix (this proposal only)</h3>
        <ul>
          {docs.map((d) => {
            const src = `${APPENDIX_PREFIX}${d.docId}`;
            return (
              <li key={d.docId} className="tpl">
                <div className="row between">
                  <button className="link" onClick={() => void showSource(src, d.version)}>
                    <strong>{d.title}</strong>
                  </button>
                  {ctx.canEdit && (
                    <button className="small" draggable onDragStart={() => (drag.current = { kind: 'new', pages: docPages(d) })} onClick={() => add(docPages(d))} disabled={docPages(d).every((x) => layout.some((y) => y.src === x.src && y.p === x.p))}>
                      + all
                    </button>
                  )}
                </div>
                <div className="muted small">
                  {d.kind === 'text' ? 'Text' : 'PDF'} · {d.pageCount} p · v{d.version}
                  {usedSources.has(src) ? ' · in use' : ''}
                </div>
                {ctx.canEdit && (
                  <div className="row small">
                    {d.kind === 'text' ? (
                      <button className="link small" onClick={() => setEditor({ doc: d, title: d.title, text: d.text ?? '' })}>
                        Edit text
                      </button>
                    ) : (
                      <label className="link small file-link">
                        Replace PDF
                        <input type="file" accept="application/pdf" hidden onChange={(e) => e.target.files?.[0] && void uploadPdf(e.target.files[0], d.title, d)} />
                      </label>
                    )}
                  </div>
                )}
              </li>
            );
          })}
          {!docs.length && <li className="muted small">One-off documents and free-form text pages for this proposal.</li>}
        </ul>
        {ctx.canEdit && (
          <div className="row wrap">
            <button className="small" onClick={() => setEditor({ title: 'Clarifications', text: '# Clarifications\n\n- ' })}>
              New text page
            </button>
            <label className="button small">
              Upload PDF
              <input
                type="file"
                accept="application/pdf"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void uploadPdf(f, f.name.replace(/\.pdf$/i, ''));
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        )}
      </aside>

      <section className="panel pages-panel">
        <div className="toolbar">
          <h3>
            Proposal pages <span className="muted">({layout.length}{includeCover ? ' + cover' : ''}{includeToc ? ' + contents' : ''})</span>
          </h3>
        </div>
        <div className="row wrap">
          <button onClick={() => void runRules()} disabled={!ctx.canEdit || !!busy}>
            Apply intake form rules
          </button>
          <button onClick={() => void combine()} disabled={!layout.length || !!busy}>
            Combine preview
          </button>
          <button className="primary" onClick={() => void save()} disabled={!ctx.canEdit || !dirty || !!busy}>
            Save layout
          </button>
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
            Generated cover page
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={includeToc}
              disabled={!ctx.canEdit}
              onChange={(e) => {
                setIncludeToc(e.target.checked);
                setDirty(true);
              }}
            />
            Generated table of contents
          </label>
        </div>
        <div className="row wrap control-strip">
          <label className="small">
            Template{' '}
            <select value={productId} disabled={!ctx.canEdit} onChange={(e) => (e.target.value ? applyProduct(e.target.value) : setProductId(''))}>
              <option value="">— none —</option>
              {products.map((p) => (
                <option key={p.productTemplateId} value={p.productTemplateId}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="small">
            Combined BOM{' '}
            <select
              value={combinedBom}
              disabled={!ctx.canEdit}
              onChange={(e) => {
                setCombinedBom(e.target.value as BomPlacement);
                setDirty(true);
              }}
            >
              <option value="none">Not included</option>
              <option value="top">At the top</option>
              <option value="appendix">In the appendix</option>
            </select>
          </label>
          <label className="small">
            Project #{' '}
            <input
              ref={projectInput}
              style={{ width: 130 }}
              placeholder="e.g. 24-0137"
              value={projectNumber}
              disabled={!ctx.canEdit}
              onChange={(e) => setProjectNumber(e.target.value)}
              onBlur={() => void saveProjectNumber()}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
          </label>
          <button className="small" disabled={!bomRows.length} onClick={() => setShowBom(true)}>
            View BOM ({bomRows.length} parts)
          </button>
          <button
            className="small"
            disabled={!bomRows.length}
            onClick={() => excel()}
          >
            Excel
          </button>
        </div>
        {busy && <div className="muted">{busy}</div>}
        {notice && (
          <div className="warn-box" onClick={() => setNotice(null)}>
            {notice}
          </div>
        )}
        {pending && (
          <div className="warn-box">
            The intake form {pending.summary} Pages you added by hand and the appendix are kept.{' '}
            <button
              className="primary small"
              onClick={() => {
                change(pending.pages);
                setPending(null);
              }}
            >
              Apply
            </button>{' '}
            <button className="small" onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        )}
        {outdated.length > 0 && ctx.canEdit && (
          <div className="warn-box">
            Newer versions available: {outdated.map((s) => (s.startsWith(APPENDIX_PREFIX) ? docById.get(s)?.title ?? 'appendix' : s)).join(', ')}.{' '}
            <button className="primary small" onClick={() => void upgradeAll(outdated)}>
              Update all
            </button>
          </div>
        )}
        {dirty && <div className="muted small">Unsaved layout changes.</div>}

        <div
          className="page-flow"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            if (e.target === e.currentTarget) onDrop(layout.length);
          }}
        >
          {blocks.map((b, bi) => {
            const newer = (latest(b.src) ?? b.v) > b.v;
            const startIndex = b.from - 1;
            const prev = blocks[bi - 1];
            const next = blocks[bi + 1];
            return (
              <div
                key={`${b.src}-${b.from}`}
                className={`block ${dropAt === -(startIndex + 1) ? 'drop-block' : ''}`}
                onDragOver={(e) => {
                  if (drag.current?.kind === 'block') {
                    e.preventDefault();
                    setDropAt(-(startIndex + 1));
                  }
                }}
                onDrop={(e) => {
                  if (drag.current?.kind === 'block') {
                    e.stopPropagation();
                    onDrop(startIndex);
                  }
                }}
              >
                <div className="block-head">
                  <div className="row">
                    {ctx.canEdit && (
                      <span
                        className="grip"
                        draggable
                        title="Drag to move this section"
                        onDragStart={() => (drag.current = { kind: 'block', from: startIndex, to: b.to - 1 })}
                      >
                        <GripVertical size={16} />
                      </span>
                    )}
                    <div>
                    <strong className="small">{title(b.src)}</strong> <span className="muted small">v{b.v}</span>
                    {layout[startIndex]?.r && <span className="muted small"> · {layout[startIndex]!.r === 'manual' ? 'added by hand' : `rule ${layout[startIndex]!.r}`}</span>}
                    {newer && ctx.canEdit && (
                      <button className="link small" onClick={() => upgrade(b.src)}>
                        {' '}
                        · use newer v{latest(b.src)}
                      </button>
                    )}
                    </div>
                  </div>
                  {ctx.canEdit && (
                    <div className="row">
                      <button className="icon" disabled={!prev} title="Move section up" onClick={() => prev && moveBlock(startIndex, b.to - 1, prev.from - 1)}>
                        <ChevronUp size={16} />
                      </button>
                      <button className="icon" disabled={!next} title="Move section down" onClick={() => next && moveBlock(startIndex, b.to - 1, next.to)}>
                        <ChevronDown size={16} />
                      </button>
                      <button className="link small" onClick={() => change(layout.filter((_, i) => i < startIndex || i > b.to - 1))} title="Remove these pages">
                        remove
                      </button>
                    </div>
                  )}
                </div>
                <div className="thumbs">
                  {b.pages.map((p, k) => {
                    const index = startIndex + k;
                    return (
                      <div
                        key={index}
                        className={`page-card ${dropAt === index ? 'drop-before' : ''}`}
                        draggable={ctx.canEdit}
                        onDragStart={() => (drag.current = { kind: 'layout', index })}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDropAt(index);
                        }}
                        onDragLeave={() => setDropAt(null)}
                        onDrop={(e) => {
                          e.stopPropagation();
                          onDrop(index);
                        }}
                        onClick={() => void showSource(b.src, b.v, p)}
                      >
                        <Thumb proposalId={proposalId} src={b.src} v={b.v} p={p} width={96} />
                        <div className="row between small">
                          <span>
                            #{index + 1} · p.{p}
                          </span>
                          {ctx.canEdit && (
                            <button
                              className="link small"
                              onClick={(e) => {
                                e.stopPropagation();
                                change(layout.filter((_, i) => i !== index));
                              }}
                              aria-label="Remove page"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {!layout.length && (
            <div className="muted empty-drop">No pages yet. Click “Apply intake form rules”, or drag templates and pages here.</div>
          )}
          {layout.length > 0 && ctx.canEdit && (
            <div
              className={`end-drop ${dropAt === layout.length ? 'drop-before' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDropAt(layout.length);
              }}
              onDrop={(e) => {
                e.stopPropagation();
                onDrop(layout.length);
              }}
            >
              Drop here to add at the end
            </div>
          )}
        </div>
      </section>

      <section className="panel preview">
        <h3>{preview?.title ?? 'Preview'}</h3>
        <PdfViewer ref={viewer} data={preview?.bytes ?? null} labels={preview?.labels} />
      </section>

      {showBom && (
        <Modal title={`Combined bill of materials — ${bomRows.length} parts`} onClose={() => setShowBom(false)} wide>
          <p className="muted small">Quantities are per unit × the number of units from the intake form, then summed across sections. Parts used by several sections are highlighted.</p>
          <div className="unit-chips">
            {bomSections.map((s) => (
              <span key={s.src} className={`chip ${(s.units ?? 1) === 0 ? 'zero' : ''}`}>
                <strong>{s.units ?? 1}</strong> × {s.unitName ?? 'unit'} · {s.src}
              </span>
            ))}
          </div>
          <div className="table-scroll">
            <table className="grid">
              <thead>
                <tr>
                  <th>Manufacturer</th>
                  <th>Part number</th>
                  <th>Description</th>
                  <th>Qty</th>
                  <th>Used in</th>
                </tr>
              </thead>
              <tbody>
                {bomRows.map((r) => (
                  <tr key={`${r.manufacturer}|${r.partNumber}`} className={r.usedIn.length > 1 ? 'shared-part' : ''}>
                    <td>{r.manufacturer}</td>
                    <td className="mono">{r.partNumber}</td>
                    <td>{r.description}</td>
                    <td>
                      <strong>{r.qty}</strong> {r.unit}
                    </td>
                    <td className="xsmall">{r.usedIn.map((u) => `${u.src} (${u.qty})`).join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row end">
            <button onClick={() => downloadText(`${ctx.proposal.number} combined BOM.csv`, bomCsv(bomRows))}>Download CSV</button>
            <button onClick={() => excel()}>
              Download Excel (roll-up + sections)
            </button>
            <button className="primary" onClick={() => setShowBom(false)}>
              Close
            </button>
          </div>
        </Modal>
      )}

      {editor && (
        <div className="modal-bg" onClick={() => setEditor(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>{editor.doc ? 'Edit text page' : 'New text page'}</h3>
            <input value={editor.title} onChange={(e) => setEditor({ ...editor, title: e.target.value })} placeholder="Title" />
            <textarea rows={16} value={editor.text} onChange={(e) => setEditor({ ...editor, text: e.target.value })} />
            <div className="muted small">
              Formatting: <code># Heading</code>, <code>## Subheading</code>, <code>- bullet</code>, <code>1. item</code>, <code>**bold**</code>, tables with <code>| a | b |</code>.
              {editor.doc ? ' Saving creates a new version; use “use newer” on the layout to switch to it.' : ''}
            </div>
            <div className="row">
              <button className="primary" onClick={() => void saveText()} disabled={!editor.title.trim() || !editor.text.trim() || !!busy}>
                Save
              </button>
              <button onClick={() => setEditor(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

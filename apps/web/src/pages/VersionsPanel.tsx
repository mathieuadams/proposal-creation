import { useCallback, useEffect, useState } from 'react';
import { layoutDiff, type ProposalVersion, type TemplateMeta } from '@proposal/shared';
import { bomFileName, bomHeading, bomSectionsFor, downloadBomWorkbook } from '../bomBundle';
import { api } from '../api';
import type { ProposalCtx } from './ProposalPage';

/** Presigned URLs carry Content-Disposition: attachment, so this downloads without leaving the page. */
function open(url: string) {
  window.location.assign(url);
}

export function VersionsPanel({ ctx }: { ctx: ProposalCtx }) {
  const id = ctx.proposal.proposalId;
  const [versions, setVersions] = useState<ProposalVersion[]>([]);
  const [auditItems, setAudit] = useState<{ action: string; userName: string; at: string }[]>([]);
  const [job, setJob] = useState<{ jobId: string; status: string; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [library, setLibrary] = useState<Map<string, TemplateMeta>>(new Map());

  useEffect(() => {
    api.templates(true).then((r) => setLibrary(new Map(r.items.map((t) => [t.templateId, t]))), () => undefined);
  }, []);

  async function bomExcel(v: ProposalVersion) {
    try {
      const sections = await bomSectionsFor(v.pages ?? [], v.intakeSnapshot, library);
      if (!sections.length) throw new Error('This version has no engineering sections with a bill of materials');
      if (!ctx.proposal.projectNumber) throw new Error('Enter the project number on the Pages tab first — it names the BOM file');
      downloadBomWorkbook(bomFileName(ctx.proposal, ` v${v.version}`), bomHeading(ctx.proposal, ` v${v.version}`), sections);
    } catch (e) {
      ctx.handleError(e);
    }
  }

  const load = useCallback(async () => {
    const [v, a] = await Promise.all([api.versions(id), api.audit(id)]);
    setVersions(v.items);
    setAudit(a.items);
  }, [id]);

  useEffect(() => {
    load().catch(ctx.handleError);
  }, [load, ctx.handleError]);

  useEffect(() => {
    if (!job || job.status === 'done' || job.status === 'failed') return;
    const t = setInterval(async () => {
      try {
        const j = await api.job(job.jobId);
        setJob({ jobId: j.jobId, status: j.status, error: j.error });
        if (j.status === 'done' || j.status === 'failed') await load();
      } catch (e) {
        ctx.handleError(e);
      }
    }, 2500);
    return () => clearInterval(t);
  }, [job, load, ctx]);

  async function compile() {
    setBusy(true);
    try {
      const r = await api.compile(id, ctx.proposal.lockVersion);
      ctx.setProposal(r.proposal);
      setJob({ jobId: r.jobId, status: 'queued' });
      await load();
    } catch (e) {
      ctx.handleError(e);
    } finally {
      setBusy(false);
    }
  }

  async function run(fn: () => Promise<{ url: string }>) {
    try {
      open((await fn()).url);
    } catch (e) {
      ctx.handleError(e);
    }
  }

  async function exportIntake(v: number) {
    try {
      const { answers } = await api.intakeSnapshot(id, v);
      const blob = new Blob([JSON.stringify(answers, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${ctx.proposal.number} v${v} intake.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      ctx.handleError(e);
    }
  }

  return (
    <div className="versions">
      <div className="card">
        <div className="toolbar">
          <div>
            <h3>Compile</h3>
            <div className="muted small">
              Freezes the current intake and {(ctx.proposal.pages ?? []).length}-page layout into version {ctx.proposal.currentVersion + 1} and builds the official PDF on the server.
            </div>
          </div>
          <button className="primary" onClick={() => void compile()} disabled={!ctx.canEdit || busy || !(ctx.proposal.pages ?? []).length}>
            Compile v{ctx.proposal.currentVersion + 1}
          </button>
        </div>
        {job && (
          <div className={job.status === 'failed' ? 'error' : 'muted'}>
            Compile job: {job.status}
            {job.error ? ` — ${job.error}` : ''}
          </div>
        )}
      </div>

      {versions.map((v, i) => (
        <VersionCard
          key={v.version}
          v={v}
          previous={versions[i + 1]}
          onDownload={() => void run(() => api.download(id, v.version))}
          onExtract={(body) => void run(() => api.extract(id, v.version, body))}
          onExport={() => void exportIntake(v.version)}
          onBom={() => void bomExcel(v)}
        />
      ))}
      {!versions.length && <div className="muted">No versions yet. Compile to create version 1.</div>}

      <div className="card">
        <h3>Activity</h3>
        <ul className="audit">
          {auditItems.map((a) => (
            <li key={`${a.at}${a.userName}${a.action}`}>
              <span className="muted">{new Date(a.at).toLocaleString()}</span> {a.userName} — {a.action}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function VersionCard({
  v,
  previous,
  onDownload,
  onExtract,
  onExport,
  onBom,
}: {
  v: ProposalVersion;
  previous?: ProposalVersion;
  onDownload: () => void;
  onExtract: (body: { templateIds?: string[]; ranges?: { from: number; to: number }[] }) => void;
  onExport: () => void;
  onBom: () => void;
}) {
  const [section, setSection] = useState('');
  const [range, setRange] = useState('');
  const ready = Boolean(v.compiledKey);

  const { added, removed, changed } = layoutDiff(previous?.pages ?? [], v.pages ?? []);
  const label = (src: string) => (src.startsWith('APPX:') ? 'an appendix document' : src);

  function extractRange() {
    const ranges = range
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => {
        const [a, b] = p.split('-').map((x) => Number(x.trim()));
        return { from: a!, to: b ?? a! };
      });
    if (ranges.length && ranges.every((r) => Number.isInteger(r.from) && Number.isInteger(r.to))) onExtract({ ranges });
  }

  return (
    <div className="card">
      <div className="toolbar">
        <div>
          <h3>Version {v.version}</h3>
          <div className="muted small">
            {new Date(v.createdAt).toLocaleString()} by {v.createdBy} · {(v.pages ?? []).length} layout pages · {ready ? `${v.pageCount} pages` : 'compiling…'}
          </div>
          {previous && (
            <div className="small">
              Changes since v{previous.version}: {added.length ? `added ${added.map(label).join(', ')}; ` : ''}
              {removed.length ? `removed ${removed.map(label).join(', ')}; ` : ''}
              {changed.length ? `pages or version changed in ${changed.map(label).join(', ')}` : ''}
              {!added.length && !removed.length && !changed.length ? 'same pages (intake may differ)' : ''}
            </div>
          )}
        </div>
        <div className="row">
          <button onClick={onDownload} disabled={!ready} className="primary">
            Download PDF
          </button>
          <button onClick={onBom}>BOM (Excel)</button>
          <button onClick={onExport}>Export intake JSON</button>
        </div>
      </div>
      {ready && (
        <div className="row wrap">
          <select value={section} onChange={(e) => setSection(e.target.value)}>
            <option value="">Extract a section…</option>
            {[...new Set(v.sectionPages?.map((s) => s.templateId) ?? [])].map((id) => (
              <option key={id} value={id}>
                {id.startsWith('APPX:') ? 'Appendix document' : id} (p.{' '}
                {v.sectionPages!
                  .filter((s) => s.templateId === id)
                  .map((s) => (s.from === s.to ? s.from : `${s.from}–${s.to}`))
                  .join(', ')}
                )
              </option>
            ))}
          </select>
          <button disabled={!section} onClick={() => onExtract({ templateIds: [section] })}>
            Extract section
          </button>
          <input placeholder="Pages, e.g. 1-5, 23-42" value={range} onChange={(e) => setRange(e.target.value)} />
          <button disabled={!range.trim()} onClick={extractRange}>
            Extract pages
          </button>
        </div>
      )}
    </div>
  );
}

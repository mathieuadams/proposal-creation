import { useCallback, useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useParams } from 'react-router-dom';
import type { IntakeAnswers, Proposal, ProposalStatus, ProposalTemplate } from '@proposal/shared';
import { api, ApiError } from '../api';
import { useSession } from '../App';
import { IntakeForm } from './IntakeForm';
import { AssemblyBoard } from './AssemblyBoard';
import { VersionsPanel } from './VersionsPanel';

export interface ProposalCtx {
  proposal: Proposal;
  answers: IntakeAnswers;
  canEdit: boolean;
  setProposal: (p: Proposal) => void;
  setAnswers: (a: IntakeAnswers) => void;
  /** Shows a conflict banner for a 409 and returns true; rethrows other errors. */
  handleError: (e: unknown) => void;
  reload: () => Promise<void>;
}

const STATUSES: ProposalStatus[] = ['Draft', 'In review', 'Issued', 'Archived'];

export function ProposalPage() {
  const { id = '' } = useParams();
  const { me } = useSession();
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [answers, setAnswers] = useState<IntakeAnswers>({});
  const [viewers, setViewers] = useState<{ name: string }[]>([]);
  const [conflict, setConflict] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sets, setSets] = useState<ProposalTemplate[]>([]);

  useEffect(() => {
    api.proposalTemplates().then((r) => setSets(r.items), () => undefined);
  }, []);

  const reload = useCallback(async () => {
    const d = await api.getProposal(id);
    setProposal(d.proposal);
    setAnswers(d.answers);
    setViewers(d.viewers);
    setConflict(null);
  }, [id]);

  useEffect(() => {
    reload().catch((e: Error) => setError(e.message));
  }, [reload]);

  // Presence: tell others this proposal is open, and see who else has it open.
  useEffect(() => {
    const beat = () =>
      api
        .heartbeat(id)
        .then(() => api.getProposal(id))
        .then((d) => setViewers(d.viewers))
        .catch(() => undefined);
    void beat();
    const t = setInterval(beat, 30_000);
    return () => clearInterval(t);
  }, [id]);

  const handleError = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 409) setConflict(e.message);
    else setError((e as Error).message);
  }, []);

  if (error && !proposal) return <div className="error">{error}</div>;
  if (!proposal) return <div className="loading">Loading proposal…</div>;

  const canEdit = me.role !== 'Viewer' && proposal.status !== 'Archived';
  const ctx: ProposalCtx = { proposal, answers, canEdit, setProposal, setAnswers, handleError, reload };

  async function changeStatus(s: ProposalStatus) {
    try {
      const r = await api.setStatus(id, s, proposal!.lockVersion);
      setProposal(r.proposal);
    } catch (e) {
      handleError(e);
    }
  }

  async function changeSet(templateSetId: string) {
    try {
      const r = await api.setProposalTemplate(id, templateSetId, proposal!.lockVersion);
      setProposal(r.proposal);
    } catch (e) {
      handleError(e);
    }
  }

  return (
    <section>
      <div className="toolbar">
        <div>
          <div className="muted">{proposal.number}</div>
          <h1>{proposal.name}</h1>
        </div>
        <div className="row">
          {viewers.length > 0 && <span className="presence">Also open by {viewers.map((v) => v.name).join(', ')}</span>}
          <select value={proposal.templateSetId ?? ''} disabled={!canEdit} onChange={(e) => void changeSet(e.target.value)} title="Proposal template">
            {sets.map((t) => (
              <option key={t.templateSetId} value={t.templateSetId}>
                {t.name}
              </option>
            ))}
          </select>
          <select value={proposal.status} disabled={me.role === 'Viewer'} onChange={(e) => void changeStatus(e.target.value as ProposalStatus)}>
            {STATUSES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
      </div>
      {conflict && (
        <div className="conflict">
          {conflict}{' '}
          <button onClick={() => void reload()} className="primary">
            Reload
          </button>
        </div>
      )}
      {error && (
        <div className="error" onClick={() => setError(null)}>
          {error}
        </div>
      )}
      <nav className="tabs">
        <NavLink to="intake">1. Intake</NavLink>
        <NavLink to="assembly">2. Pages, appendix and preview</NavLink>
        <NavLink to="versions">3. Compile, versions and export</NavLink>
      </nav>
      <Routes>
        <Route path="intake" element={<IntakeForm ctx={ctx} />} />
        <Route path="assembly" element={<AssemblyBoard ctx={ctx} />} />
        <Route path="versions" element={<VersionsPanel ctx={ctx} />} />
        <Route path="*" element={<Navigate to="intake" replace />} />
      </Routes>
    </section>
  );
}

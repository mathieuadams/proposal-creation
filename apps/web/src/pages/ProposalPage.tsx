import { useCallback, useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useParams } from 'react-router-dom';
import type { IntakeAnswers, Proposal, ProposalStatus, ProposalTemplate } from '@proposal/shared';
import { api, ApiError } from '../api';
import { useSession } from '../App';
import { IntakeForm } from './IntakeForm';
import { Modal, StatusPill, useToast } from '../ui';
import { ClientProjectPicker } from '../components/ClientProjectPicker';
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
  const [moving, setMoving] = useState(false);
  const [target, setTarget] = useState<{ clientId: string; projectId: string } | null>(null);
  const toast = useToast();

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

  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 409) setConflict(e.message);
      else toast('error', (e as Error).message);
    },
    [toast],
  );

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

  async function move() {
    if (!target) return;
    try {
      const r = await api.setProject(id, target.clientId, target.projectId, proposal!.lockVersion);
      setProposal(r.proposal);
      setMoving(false);
      toast('ok', `Moved to ${r.proposal.clientName} · ${r.proposal.projectName}`);
    } catch (e) {
      handleError(e);
    }
  }

  return (
    <section>
      <div className="page-head">
        <div>
          <div className="crumbs">
            <span className="mono">{proposal.number}</span>
            <span>·</span>
            {proposal.clientName ? (
              <span>
                {proposal.clientName} › {proposal.projectName}
              </span>
            ) : (
              <span className="muted">No client yet</span>
            )}
            {canEdit && (
              <button className="link small" onClick={() => setMoving(true)}>
                {proposal.clientName ? 'change' : 'assign client'}
              </button>
            )}
          </div>
          <h1>
            {proposal.name} <StatusPill status={proposal.status} />
          </h1>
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
      {moving && (
        <Modal title="Client and project" onClose={() => setMoving(false)}>
          <ClientProjectPicker initialClientId={proposal.clientId} initialProjectId={proposal.projectId} onChange={(v) => setTarget(v)} />
          <div className="row end">
            <button onClick={() => setMoving(false)}>Cancel</button>
            <button className="primary" disabled={!target} onClick={() => void move()}>
              Save
            </button>
          </div>
        </Modal>
      )}
      <Routes>
        <Route path="intake" element={<IntakeForm ctx={ctx} />} />
        <Route path="assembly" element={<AssemblyBoard ctx={ctx} />} />
        <Route path="versions" element={<VersionsPanel ctx={ctx} />} />
        <Route path="*" element={<Navigate to="intake" replace />} />
      </Routes>
    </section>
  );
}

import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Proposal, ProposalTemplate } from '@proposal/shared';
import { api } from '../api';
import { useSession } from '../App';

const STATUSES = ['', 'Draft', 'In review', 'Issued', 'Archived'];

export function ProposalList() {
  const { me } = useSession();
  const nav = useNavigate();
  const [scope, setScope] = useState<'mine' | 'all'>('all');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<Proposal[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sets, setSets] = useState<ProposalTemplate[]>([]);
  const [setId, setSetId] = useState('');

  useEffect(() => {
    api.proposalTemplates().then((r) => {
      setSets(r.items);
      setSetId((cur) => cur || r.items[0]?.templateSetId || '');
    }, () => undefined);
  }, []);

  async function load(next?: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await api.listProposals({ scope, status, cursor: next });
      setItems((prev) => (next ? [...prev, ...res.items] : res.items));
      setCursor(res.cursor);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, status]);

  async function create() {
    setBusy(true);
    try {
      const { proposal } = await api.createProposal({}, 'New proposal', setId || undefined);
      nav(`/p/${proposal.proposalId}/intake`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const q = search.trim().toLowerCase();
  const shown = q ? items.filter((p) => `${p.number} ${p.name} ${p.ownerName ?? ''}`.toLowerCase().includes(q)) : items;

  return (
    <section>
      <div className="toolbar">
        <h1>Proposals</h1>
        <div className="row">
          <input placeholder="Search number, name, owner" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={scope} onChange={(e) => setScope(e.target.value as 'mine' | 'all')}>
            <option value="all">All proposals</option>
            <option value="mine">My proposals</option>
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s || 'Any status'}
              </option>
            ))}
          </select>
          {me.role !== 'Viewer' && (
            <>
              <select value={setId} onChange={(e) => setSetId(e.target.value)} title="Proposal template">
                {sets.map((t) => (
                  <option key={t.templateSetId} value={t.templateSetId}>
                    {t.name}
                  </option>
                ))}
              </select>
              <button className="primary" onClick={() => void create()} disabled={busy}>
                New proposal
              </button>
            </>
          )}
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      <table className="grid">
        <thead>
          <tr>
            <th>Number</th>
            <th>Name</th>
            <th>Status</th>
            <th>Owner</th>
            <th>Version</th>
            <th>Updated</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((p) => (
            <tr key={p.proposalId}>
              <td>
                <Link to={`/p/${p.proposalId}/intake`}>{p.number}</Link>
              </td>
              <td>{p.name}</td>
              <td>
                <span className={`pill s-${p.status.replace(' ', '-').toLowerCase()}`}>{p.status}</span>
              </td>
              <td>{p.ownerName}</td>
              <td>{p.currentVersion ? `v${p.currentVersion}` : '—'}</td>
              <td>
                {new Date(p.updatedAt).toLocaleString()} by {p.updatedBy}
              </td>
            </tr>
          ))}
          {!shown.length && !busy && (
            <tr>
              <td colSpan={6} className="empty">
                No proposals yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {cursor && (
        <button onClick={() => void load(cursor)} disabled={busy}>
          Load more
        </button>
      )}
    </section>
  );
}

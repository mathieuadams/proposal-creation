import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Activity, Plus, Search } from 'lucide-react';
import type { Client, FeedItem, ProductTemplate, Proposal, ProposalTemplate } from '@proposal/shared';
import { api } from '../api';
import { useSession } from '../App';
import { Skeleton, StatusPill, timeAgo, usePolling, useToast } from '../ui';
import { ClientProjectPicker } from '../components/ClientProjectPicker';
import { Modal } from '../ui';

const STATUS_TABS = ['Active', 'Draft', 'In review', 'Issued', 'Archived', 'All'] as const;

const ACTION_LABEL: Record<string, string> = {
  create: 'created',
  layout: 'updated the page layout of',
  compile: 'compiled',
  status: 'changed the status of',
  extract: 'extracted pages from',
  'appendix-add': 'added an appendix to',
  'appendix-update': 'updated an appendix in',
  project: 'moved',
  'proposal-template': 'changed the rule set of',
};

export function ProposalList() {
  const { me } = useSession();
  const [scope, setScope] = useState<'mine' | 'all'>('all');
  const [tab, setTab] = useState<(typeof STATUS_TABS)[number]>('Active');
  const [search, setSearch] = useState('');
  const [clientFilter, setClientFilter] = useState('');
  const [items, setItems] = useState<Proposal[] | null>(null);
  const [clients, setClients] = useState<Client[]>([]);
  const [feed, setFeed] = useState<(FeedItem & { status?: string })[] | null>(null);
  const [creating, setCreating] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      const res = await api.listProposals({ scope });
      setItems(res.items);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  }, [scope, toast]);

  useEffect(() => {
    setItems(null);
    void load();
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);

  usePolling(() => {
    api.feed(30).then((r) => setFeed(r.items), () => undefined);
  }, 15_000);

  useEffect(() => {
    api.clients().then((r) => setClients(r.items), () => undefined);
  }, []);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (items ?? []).filter((p) => {
      if (tab === 'Active' && p.status === 'Archived') return false;
      if (tab !== 'Active' && tab !== 'All' && p.status !== tab) return false;
      if (clientFilter && p.clientId !== clientFilter) return false;
      return !q || `${p.number} ${p.name} ${p.clientName ?? ''} ${p.projectName ?? ''} ${p.ownerName ?? ''}`.toLowerCase().includes(q);
    });
  }, [items, tab, search, clientFilter]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of items ?? []) {
      c[p.status] = (c[p.status] ?? 0) + 1;
      if (p.status !== 'Archived') c.Active = (c.Active ?? 0) + 1;
    }
    c.All = items?.length ?? 0;
    return c;
  }, [items]);

  return (
    <div className="page-grid">
      <section>
        <header className="page-head">
          <div>
            <h1>Proposals</h1>
            <p className="muted">Open an existing proposal or start a new one for a client project.</p>
          </div>
          {me.role !== 'Viewer' && (
            <button className="primary lg" onClick={() => setCreating(true)}>
              <Plus size={18} /> New proposal
            </button>
          )}
        </header>

        <div className="filters">
          <div className="search">
            <Search size={16} />
            <input placeholder="Search number, name, client, project, owner" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <select value={clientFilter} onChange={(e) => setClientFilter(e.target.value)}>
            <option value="">All clients</option>
            {clients.map((c) => (
              <option key={c.clientId} value={c.clientId}>
                {c.name}
              </option>
            ))}
          </select>
          <div className="seg">
            <button className={scope === 'all' ? 'on' : ''} onClick={() => setScope('all')}>
              Everyone
            </button>
            <button className={scope === 'mine' ? 'on' : ''} onClick={() => setScope('mine')}>
              Mine
            </button>
          </div>
        </div>
        <div className="tabs-pills">
          {STATUS_TABS.map((t) => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {t} <span className="count">{counts[t] ?? 0}</span>
            </button>
          ))}
        </div>

        <div className="card flush">
          {items === null ? (
            <Skeleton rows={6} />
          ) : (
            <table className="grid hover">
              <thead>
                <tr>
                  <th>Proposal</th>
                  <th>Client · Project</th>
                  <th>Status</th>
                  <th>Owner</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.proposalId}>
                    <td>
                      <Link to={`/p/${p.proposalId}/intake`} className="row-link">
                        <span className="mono muted">{p.number}</span> <strong>{p.name}</strong>
                      </Link>
                    </td>
                    <td>{p.clientName ? `${p.clientName} · ${p.projectName ?? ''}` : <span className="muted">Not assigned</span>}</td>
                    <td>
                      <StatusPill status={p.status} />
                    </td>
                    <td className="muted">{p.ownerName}</td>
                    <td className="muted" title={new Date(p.updatedAt).toLocaleString()}>
                      {timeAgo(p.updatedAt)} · {p.updatedBy}
                    </td>
                  </tr>
                ))}
                {!shown.length && (
                  <tr>
                    <td colSpan={5} className="empty">
                      Nothing here yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <aside className="card feed">
        <h3>
          <Activity size={16} /> Live activity
        </h3>
        {feed === null ? (
          <Skeleton rows={6} />
        ) : (
          <ul>
            {feed.map((f) => (
              <li key={`${f.at}-${f.proposalId}-${f.action}`}>
                <div className="feed-dot" />
                <div>
                  <div className="small">
                    <strong>{f.userName?.replace(/@.*/, '')}</strong> {ACTION_LABEL[f.action] ?? f.action}{' '}
                    <Link to={`/p/${f.proposalId}/intake`}>{f.number ?? 'a proposal'}</Link>
                    {f.name ? ` ${f.name}` : ''}
                  </div>
                  <div className="muted xsmall">
                    {timeAgo(f.at)}
                    {f.clientName ? ` · ${f.clientName}` : ''}
                  </div>
                </div>
              </li>
            ))}
            {!feed.length && <li className="muted small">No activity yet.</li>}
          </ul>
        )}
      </aside>

      {creating && <NewProposal onClose={() => setCreating(false)} />}
    </div>
  );
}

function NewProposal({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [sets, setSets] = useState<ProposalTemplate[]>([]);
  const [setId, setSetId] = useState('');
  const [products, setProducts] = useState<ProductTemplate[]>([]);
  const [productId, setProductId] = useState('');
  const [link, setLink] = useState<{ clientId: string; projectId: string; projectName: string } | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.proposalTemplates().then((r) => {
      setSets(r.items);
      setSetId((cur) => cur || r.items[0]?.templateSetId || '');
    }, () => undefined);
    api.products().then((r) => setProducts(r.items.sort((a, b) => a.name.localeCompare(b.name))), () => undefined);
  }, []);

  async function create() {
    if (!link) return;
    setBusy(true);
    try {
      const { proposal } = await api.createProposal({
        answers: name ? { projectName: name } : {},
        name: name || link.projectName,
        templateSetId: setId || undefined,
        productTemplateId: productId || undefined,
        clientId: link.clientId,
        projectId: link.projectId,
      });
      toast('ok', `${proposal.number} created`);
      nav(`/p/${proposal.proposalId}/intake`);
    } catch (e) {
      toast('error', (e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Modal title="New proposal" onClose={onClose}>
      <ClientProjectPicker
        onChange={(l) => {
          setLink(l);
          if (l && !name) setName(l.projectName);
        }}
      />
      <div className="field">
        <label>Proposal name</label>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Defaults to the project name" />
      </div>
      <div className="field">
        <label>Template (the product tier this proposal starts from)</label>
        <div className="choice-grid">
          <button className={`choice ${productId === '' ? 'on' : ''}`} onClick={() => setProductId('')}>
            <strong>Blank</strong>
            <span className="muted xsmall">Pages come from the intake form rules</span>
          </button>
          {products.map((p) => (
            <button
              key={p.productTemplateId}
              className={`choice ${productId === p.productTemplateId ? 'on' : ''}`}
              onClick={() => {
                setProductId(p.productTemplateId);
                if (p.ruleSetId) setSetId(p.ruleSetId);
              }}
            >
              <strong>{p.name}</strong>
              <span className="muted xsmall">{p.sections.length} sections</span>
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <label>Rule set (drives page selection from the intake form)</label>
        <select value={setId} onChange={(e) => setSetId(e.target.value)}>
          {sets.map((t) => (
            <option key={t.templateSetId} value={t.templateSetId}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <div className="row end">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={!link || busy} onClick={() => void create()}>
          Create and open intake form
        </button>
      </div>
    </Modal>
  );
}

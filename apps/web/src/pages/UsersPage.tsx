import { useCallback, useEffect, useState } from 'react';
import { Activity, KeyRound, Plus, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { AppUser, Role, UserActivity } from '@proposal/shared';
import { api } from '../api';
import { useSession } from '../App';
import { Modal, Skeleton, useToast } from '../ui';

const ROLE_LABEL: Record<Role, string> = { Admin: 'Admin', Editor: 'User', Viewer: 'Viewer (read only)' };

/** Admin only: create accounts, reset passwords, set roles, disable accounts. */
export function UsersPage() {
  const { me } = useSession();
  const toast = useToast();
  const [items, setItems] = useState<AppUser[] | null>(null);
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ email: '', name: '', role: 'Editor' as Role, sendEmail: true });
  const [secret, setSecret] = useState<{ email: string; password: string; created: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [act, setAct] = useState<{ user: AppUser; items: UserActivity[] | null } | null>(null);

  const load = useCallback(() => api.users().then((r) => setItems(r.items), (e: Error) => toast('error', e.message)), [toast]);
  useEffect(() => {
    if (me.role === 'Admin') void load();
  }, [load, me.role]);

  if (me.role !== 'Admin') return <div className="empty">Only admins can manage users.</div>;

  async function run<T>(key: string, fn: () => Promise<T>, ok?: string) {
    setBusy(key);
    try {
      const r = await fn();
      if (ok) toast('ok', ok);
      await load();
      return r;
    } catch (e) {
      toast('error', (e as Error).message);
      return undefined;
    } finally {
      setBusy(null);
    }
  }

  async function create() {
    const r = await run('create', () => api.createUser({ email: form.email.trim(), name: form.name.trim() || undefined, role: form.role, sendEmail: form.sendEmail }));
    if (!r) return;
    setAdding(false);
    setSecret({ email: r.user.email, password: r.temporaryPassword, created: true });
    setForm({ email: '', name: '', role: 'Editor', sendEmail: true });
  }

  async function reset(u: AppUser) {
    if (!confirm(`Reset the password of ${u.email}? They will sign in with a temporary password and choose a new one.`)) return;
    const r = await run(`reset:${u.username}`, () => api.resetPassword(u.username));
    if (r) setSecret({ email: u.email, password: r.temporaryPassword, created: false });
  }

  async function showActivity(u: AppUser) {
    setAct({ user: u, items: null });
    try {
      const r = await api.userActivity(u.username);
      setAct({ user: u, items: r.items });
    } catch (e) {
      toast('error', (e as Error).message);
      setAct(null);
    }
  }

  const shown = (items ?? []).filter((u) => `${u.email} ${u.name ?? ''} ${u.role}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Users</h1>
          <p className="muted">Create accounts, reset passwords and choose who is an admin. Users build proposals; admins also manage the library, rules and users.</p>
        </div>
        <button className="primary lg" onClick={() => setAdding(true)}>
          <Plus size={18} /> New user
        </button>
      </header>
      <div className="filters">
        <div className="search">
          <Search size={16} />
          <input placeholder="Search users" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      {items === null ? (
        <Skeleton rows={6} />
      ) : (
        <div className="card">
          <table className="grid">
            <thead>
              <tr>
                <th>Email</th>
                <th>Name</th>
                <th>Role</th>
                <th>Status</th>
                <th>Last active</th>
                <th>Created</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((u) => {
                const self = u.email.toLowerCase() === me.name.toLowerCase();
                return (
                  <tr key={u.username} className={u.enabled ? '' : 'muted'}>
                    <td>
                      {u.email}
                      {self && <span className="badge">you</span>}
                    </td>
                    <td>{u.name ?? '—'}</td>
                    <td>
                      <select
                        value={u.role}
                        disabled={!!busy || (self && u.role === 'Admin')}
                        onChange={(e) => void run(`role:${u.username}`, () => api.setUserRole(u.username, e.target.value as Role), `${u.email} is now ${ROLE_LABEL[e.target.value as Role]}`)}
                      >
                        {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABEL[r]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="small">
                      {!u.enabled ? 'Disabled' : u.status === 'FORCE_CHANGE_PASSWORD' ? 'Must set password' : u.status === 'CONFIRMED' ? 'Active' : u.status === 'EXTERNAL_PROVIDER' ? 'Single sign-on' : u.status}
                    </td>
                    <td className="small" title={u.lastSeenAt ? new Date(u.lastSeenAt).toLocaleString() : ''}>
                      {u.lastSeenAt ? ago(u.lastSeenAt) : <span className="muted">Never</span>}
                    </td>
                    <td className="small muted">{u.createdAt ? new Date(u.createdAt).toLocaleDateString() : ''}</td>
                    <td className="row end">
                      <button className="small" onClick={() => void showActivity(u)}>
                        <Activity size={14} /> Activity
                      </button>
                      {u.status !== 'EXTERNAL_PROVIDER' && (
                        <button className="small" disabled={!!busy} onClick={() => void reset(u)}>
                          <KeyRound size={14} /> Reset password
                        </button>
                      )}
                      {!self && (
                        <button
                          className="small"
                          disabled={!!busy}
                          onClick={() =>
                            (u.enabled ? confirm(`Disable ${u.email}? They will not be able to sign in.`) : true) &&
                            void run(`en:${u.username}`, () => api.setUserEnabled(u.username, !u.enabled), u.enabled ? `${u.email} disabled` : `${u.email} enabled`)
                          }
                        >
                          {u.enabled ? 'Disable' : 'Enable'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!shown.length && (
                <tr>
                  <td colSpan={7} className="empty">
                    No users match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {adding && (
        <Modal title="New user" onClose={() => setAdding(false)}>
          <div className="fields one">
            <div className="field">
              <label>Email (used to sign in)</label>
              <input type="email" autoFocus value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div className="field">
              <label>Name (optional)</label>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="field">
              <label>Role</label>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
                {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
            </div>
            <label className="check">
              <input type="checkbox" checked={form.sendEmail} onChange={(e) => setForm({ ...form, sendEmail: e.target.checked })} /> Email the sign-in details to the user
            </label>
          </div>
          <div className="row end">
            <button onClick={() => setAdding(false)}>Cancel</button>
            <button className="primary" disabled={!form.email.includes('@') || busy === 'create'} onClick={() => void create()}>
              {busy === 'create' ? 'Creating…' : 'Create account'}
            </button>
          </div>
        </Modal>
      )}

      {act && (
        <Modal title={`Activity — ${act.user.email}`} onClose={() => setAct(null)} wide>
          <p className="muted small">
            Last active {act.user.lastSeenAt ? `${ago(act.user.lastSeenAt)} (${new Date(act.user.lastSeenAt).toLocaleString()})` : 'never'}. Showing the latest 200 actions; history is kept for a year.
          </p>
          {act.items === null ? (
            <Skeleton rows={6} />
          ) : !act.items.length ? (
            <div className="empty">No recorded activity yet.</div>
          ) : (
            <div className="activity-list">
              <table className="grid">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>What</th>
                    <th>On</th>
                  </tr>
                </thead>
                <tbody>
                  {act.items.map((a, i) => (
                    <tr key={i}>
                      <td className="small nowrap" title={new Date(a.at).toLocaleString()}>
                        {new Date(a.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                      </td>
                      <td>{ACTIONS[a.action] ?? a.action}</td>
                      <td className="small">
                        {a.proposalId ? (
                          <Link to={`/p/${a.proposalId}`} onClick={() => setAct(null)}>
                            {describe(a) || 'Open proposal'}
                          </Link>
                        ) : a.action.startsWith('section') ? (
                          <Link to={`/sections/${a.target}`} onClick={() => setAct(null)}>
                            {a.target}
                          </Link>
                        ) : (
                          a.target ?? describe(a)
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Modal>
      )}

      {secret && (
        <Modal title={secret.created ? 'Account created' : 'Password reset'} onClose={() => setSecret(null)}>
          <p>
            Temporary password for <strong>{secret.email}</strong>. It is shown only once. They sign in with it and choose their own password.
          </p>
          <div className="row">
            <code className="secret">{secret.password}</code>
            <button className="small" onClick={() => void navigator.clipboard.writeText(secret.password).then(() => toast('ok', 'Copied'))}>
              Copy
            </button>
          </div>
          <div className="row end">
            <button className="primary" onClick={() => setSecret(null)}>
              Done
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

const ACTIONS: Record<string, string> = {
  create: 'Created a proposal',
  layout: 'Saved the proposal pages',
  'proposal-template': 'Changed the rule set of a proposal',
  'project-number': 'Set the project number',
  status: 'Changed proposal status',
  compile: 'Compiled a proposal',
  extract: 'Extracted pages',
  project: 'Moved a proposal to a client/project',
  'appendix-add': 'Added an appendix document',
  'appendix-update': 'Updated an appendix document',
  'section-publish': 'Published a section version',
  'section-settings': 'Changed section settings',
  'section-bom': 'Imported a bill of materials',
  'library-section-create': 'Created a library section',
  'library-section-update': 'Edited a library section',
  'library-section-delete': 'Deleted a library section',
  categories: 'Changed the library categories',
  'rules-create': 'Created a rule set',
  'rules-save': 'Saved rules',
  'template-create': 'Created a template',
  'template-save': 'Saved a template',
  'intake-fields': 'Changed the intake form fields',
  'user-create': 'Created a user',
  'user-role': 'Changed a user role',
  'user-reset-password': 'Reset a password',
  'user-enable': 'Enabled a user',
  'user-disable': 'Disabled a user',
};

function describe(a: UserActivity): string {
  const d = (a.detail ?? {}) as Record<string, unknown>;
  if (d.number) return String(d.number);
  if (d.status) return `Status: ${String(d.status)}`;
  if (d.version) return `Version ${String(d.version)}`;
  if (d.title) return String(d.title);
  if (d.projectNumber) return `Project # ${String(d.projectNumber)}`;
  if (d.role) return String(d.role);
  return '';
}

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 300) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 30 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return new Date(iso).toLocaleDateString();
}

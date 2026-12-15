import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Plus, Search } from 'lucide-react';
import type { AppUser, Role } from '@proposal/shared';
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
                    <td className="small muted">{u.createdAt ? new Date(u.createdAt).toLocaleDateString() : ''}</td>
                    <td className="row end">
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
                  <td colSpan={6} className="empty">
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

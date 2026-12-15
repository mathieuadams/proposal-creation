import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import { CircleHelp, FileStack, FolderKanban, LayoutTemplate, LogOut, SlidersHorizontal, Users } from 'lucide-react';
import type { IntakeSchema } from '@proposal/shared';
import { api, type Me } from './api';
import { logout } from './auth';
import { getConfig } from './config';
import { ToastProvider } from './ui';
import { ProposalList } from './pages/ProposalList';
import { ProposalPage } from './pages/ProposalPage';
import { TemplatesPage } from './pages/TemplatesPage';
import { TemplateEditor } from './pages/TemplateEditor';
import { RuleCreationPage } from './pages/RuleCreationPage';
import { ProductTemplatesPage } from './pages/ProductTemplatesPage';
import { UsersPage } from './pages/UsersPage';
import { HelpPage } from './pages/HelpPage';

interface Session {
  me: Me;
  schema: IntakeSchema;
  reloadSchema: () => Promise<void>;
}

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('Session not loaded');
  return s;
}

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [schema, setSchema] = useState<IntakeSchema | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reloadSchema = useCallback(async () => setSchema(await api.schema()), []);

  useEffect(() => {
    Promise.all([api.me(), api.schema()])
      .then(([m, s]) => {
        setMe(m);
        setSchema(s);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <div className="fatal">{error}</div>;
  if (!me || !schema) return <div className="boot">Loading…</div>;

  const { brandName } = getConfig();
  const initials = me.name.replace(/@.*/, '').split(/[._\s-]+/).map((x) => x[0]?.toUpperCase()).join('').slice(0, 2);

  return (
    <SessionContext.Provider value={{ me, schema, reloadSchema }}>
      <ToastProvider>
        <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || '/'}>
          <div className="shell">
            <aside className="sidebar">
              <div className="brand">
                <div className="logo">PB</div>
                <span>{brandName}</span>
              </div>
              <nav>
                <NavLink to="/" end>
                  <FolderKanban size={18} /> Proposals
                </NavLink>
                <NavLink to="/templates">
                  <LayoutTemplate size={18} /> Templates
                </NavLink>
                <NavLink to="/sections">
                  <FileStack size={18} /> Section library
                </NavLink>
                <NavLink to="/rules">
                  <SlidersHorizontal size={18} /> Rule creation
                </NavLink>
                {me.role === 'Admin' && (
                  <NavLink to="/users">
                    <Users size={18} /> Users
                  </NavLink>
                )}
                <NavLink to="/help">
                  <CircleHelp size={18} /> Help
                </NavLink>
              </nav>
              <div className="me">
                <div className="avatar">{initials || '?'}</div>
                <div className="me-text">
                  <div className="me-name" title={me.name}>
                    {me.name}
                  </div>
                  <div className="me-role">{me.role}</div>
                </div>
                <button className="icon" onClick={logout} title="Sign out" aria-label="Sign out">
                  <LogOut size={16} />
                </button>
              </div>
            </aside>
            <main className="content">
              <Routes>
                <Route path="/" element={<ProposalList />} />
                <Route path="/p/:id/*" element={<ProposalPage />} />
                <Route path="/templates/*" element={<ProductTemplatesPage />} />
                <Route path="/sections" element={<TemplatesPage />} />
                <Route path="/sections/new" element={<TemplateEditor />} />
                <Route path="/sections/:templateId" element={<TemplateEditor />} />
                <Route path="/rules/*" element={<RuleCreationPage />} />
                <Route path="/users" element={<UsersPage />} />
                <Route path="/help" element={<HelpPage />} />
                <Route path="*" element={<div className="empty">Page not found.</div>} />
              </Routes>
            </main>
          </div>
        </BrowserRouter>
      </ToastProvider>
    </SessionContext.Provider>
  );
}

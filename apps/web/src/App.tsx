import { createContext, useContext, useEffect, useState } from 'react';
import { BrowserRouter, Link, NavLink, Route, Routes } from 'react-router-dom';
import type { IntakeSchema } from '@proposal/shared';
import { api, type Me } from './api';
import { logout } from './auth';
import { getConfig } from './config';
import { ProposalList } from './pages/ProposalList';
import { ProposalPage } from './pages/ProposalPage';
import { TemplatesPage } from './pages/TemplatesPage';
import { ProposalTemplatesPage } from './pages/ProposalTemplatesPage';

interface Session {
  me: Me;
  schema: IntakeSchema;
}

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('Session not loaded');
  return s;
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.me(), api.schema()])
      .then(([me, schema]) => setSession({ me, schema }))
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <div className="fatal">{error}</div>;
  if (!session) return <div className="loading">Loading…</div>;

  return (
    <SessionContext.Provider value={session}>
      <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || '/'}>
        <header className="topbar">
          <Link to="/" className="brand">
            {getConfig().brandName}
          </Link>
          <nav>
            <NavLink to="/" end>
              Proposals
            </NavLink>
            <NavLink to="/templates">Template library</NavLink>
            <NavLink to="/proposal-templates">Proposal templates</NavLink>
          </nav>
          <div className="who">
            {session.me.name} · {session.me.role}
            <button className="link" onClick={logout}>
              Sign out
            </button>
          </div>
        </header>
        <main>
          <Routes>
            <Route path="/" element={<ProposalList />} />
            <Route path="/p/:id/*" element={<ProposalPage />} />
            <Route path="/templates" element={<TemplatesPage />} />
            <Route path="/proposal-templates" element={<ProposalTemplatesPage />} />
            <Route path="*" element={<div className="empty">Page not found.</div>} />
          </Routes>
        </main>
      </BrowserRouter>
    </SessionContext.Provider>
  );
}

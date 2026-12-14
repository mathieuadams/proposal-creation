import { useEffect, useState } from 'react';
import type { Client, Project } from '@proposal/shared';
import { api } from '../api';
import { useToast } from '../ui';

const NEW = '__new__';

/** Choose (or create) a client, then one of its projects (or create one). */
export function ClientProjectPicker({
  initialClientId,
  initialProjectId,
  onChange,
}: {
  initialClientId?: string;
  initialProjectId?: string;
  onChange: (v: { clientId: string; projectId: string; clientName: string; projectName: string } | null) => void;
}) {
  const toast = useToast();
  const [clients, setClients] = useState<Client[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [clientId, setClientId] = useState(initialClientId ?? '');
  const [projectId, setProjectId] = useState(initialProjectId ?? '');
  const [newClient, setNewClient] = useState('');
  const [newProject, setNewProject] = useState('');
  const [newLocation, setNewLocation] = useState('');

  useEffect(() => {
    api.clients().then((r) => setClients(r.items.sort((a, b) => a.name.localeCompare(b.name))), (e: Error) => toast('error', e.message));
  }, [toast]);

  useEffect(() => {
    setProjects([]);
    if (!clientId || clientId === NEW) return;
    api.projects(clientId).then((r) => setProjects(r.items.sort((a, b) => a.name.localeCompare(b.name))), (e: Error) => toast('error', e.message));
  }, [clientId, toast]);

  useEffect(() => {
    const c = clients.find((x) => x.clientId === clientId);
    const p = projects.find((x) => x.projectId === projectId);
    onChange(c && p ? { clientId: c.clientId, projectId: p.projectId, clientName: c.name, projectName: p.name } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, projectId, clients, projects]);

  async function addClient() {
    try {
      const { client } = await api.createClient(newClient);
      setClients((x) => [...x, client].sort((a, b) => a.name.localeCompare(b.name)));
      setClientId(client.clientId);
      setNewClient('');
    } catch (e) {
      toast('error', (e as Error).message);
    }
  }

  async function addProject() {
    try {
      const { project } = await api.createProject(clientId, newProject, newLocation || undefined);
      setProjects((x) => [...x, project]);
      setProjectId(project.projectId);
      setNewProject('');
      setNewLocation('');
    } catch (e) {
      toast('error', (e as Error).message);
    }
  }

  return (
    <div className="picker">
      <div className="field">
        <label>Client</label>
        <select
          value={clientId}
          onChange={(e) => {
            setClientId(e.target.value);
            setProjectId('');
          }}
        >
          <option value="">Choose a client…</option>
          {clients.map((c) => (
            <option key={c.clientId} value={c.clientId}>
              {c.name}
            </option>
          ))}
          <option value={NEW}>+ New client…</option>
        </select>
      </div>
      {clientId === NEW && (
        <div className="row">
          <input autoFocus placeholder="Client name" value={newClient} onChange={(e) => setNewClient(e.target.value)} />
          <button className="primary" disabled={!newClient.trim()} onClick={() => void addClient()}>
            Add client
          </button>
        </div>
      )}
      {clientId && clientId !== NEW && (
        <div className="field">
          <label>Project</label>
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">Choose a project…</option>
            {projects.map((p) => (
              <option key={p.projectId} value={p.projectId}>
                {p.name}
                {p.location ? ` — ${p.location}` : ''}
              </option>
            ))}
            <option value={NEW}>+ New project…</option>
          </select>
        </div>
      )}
      {projectId === NEW && (
        <div className="row">
          <input autoFocus placeholder="Project name" value={newProject} onChange={(e) => setNewProject(e.target.value)} />
          <input placeholder="Location (optional)" value={newLocation} onChange={(e) => setNewLocation(e.target.value)} />
          <button className="primary" disabled={!newProject.trim()} onClick={() => void addProject()}>
            Add project
          </button>
        </div>
      )}
    </div>
  );
}

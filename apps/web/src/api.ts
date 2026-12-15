import { APPENDIX_PREFIX } from '@proposal/shared';
import type {
  AppUser,
  UserActivity,
  SectionGroup,
  AppendixDoc,
  BomLine,
  BomPlacement,
  ProductTemplate,
  Client,
  FeedItem,
  Project,
  Condition,
  PageRef,
  ProposalTemplate,
  SelectionRule,
  CompileJob,
  IntakeAnswers,
  IntakeSchema,
  Proposal,
  ProposalStatus,
  ProposalVersion,
  Role,
  RuleSet,
  SelectionResult,
  TemplateMeta,
  TemplateVersion,
} from '@proposal/shared';
import { getAccessToken, login } from './auth';
import { getConfig } from './config';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown, ifMatch?: number): Promise<T> {
  const token = await getAccessToken();
  if (!token) {
    await login();
    throw new ApiError(401, 'Signing in…');
  }
  const res = await fetch(`${getConfig().apiBase}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(ifMatch !== undefined ? { 'if-match': String(ifMatch) } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (res.status === 401) {
    await login();
    throw new ApiError(401, 'Session expired, signing in again…');
  }
  if (!res.ok) throw new ApiError(res.status, String(data.message ?? res.statusText), data.details);
  return data as T;
}

export interface Me {
  id: string;
  name: string;
  role: Role;
}

export interface ProposalDetail {
  proposal: Proposal;
  answers: IntakeAnswers;
  viewers: { userId: string; name: string }[];
}

export const api = {
  me: () => call<Me>('GET', '/me'),
  schema: () => call<IntakeSchema>('GET', '/intake/schema'),
  listProposals: (q: { scope?: 'mine' | 'all'; status?: string; cursor?: string }) =>
    call<{ items: Proposal[]; cursor: string | null }>('GET', `/proposals?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][])}`),
  createProposal: (body: { answers: IntakeAnswers; name?: string; templateSetId?: string; clientId?: string; projectId?: string; productTemplateId?: string }) =>
    call<{ proposal: Proposal }>('POST', '/proposals', body),
  setProject: (id: string, clientId: string, projectId: string, lock: number) =>
    call<{ proposal: Proposal }>('PUT', `/proposals/${id}/project`, { clientId, projectId }, lock),
  clients: () => call<{ items: Client[] }>('GET', '/clients'),
  createClient: (name: string) => call<{ client: Client }>('POST', '/clients', { name }),
  projects: (clientId: string) => call<{ items: Project[] }>('GET', `/clients/${clientId}/projects`),
  createProject: (clientId: string, name: string, location?: string) => call<{ project: Project }>('POST', `/clients/${clientId}/projects`, { name, location }),
  feed: (limit = 40) => call<{ items: (FeedItem & { status?: string })[] }>('GET', `/feed?limit=${limit}`),
  saveSchema: (fields: IntakeSchema['fields'], expectedVersion: number) => call<IntakeSchema>('PUT', '/intake/schema', { fields, expectedVersion }),
  setProposalTemplate: (id: string, templateSetId: string, lock: number) =>
    call<{ proposal: Proposal }>('PUT', `/proposals/${id}/proposal-template`, { templateSetId }, lock),
  savePages: (id: string, pages: PageRef[], includeGeneratedCover: boolean, lock: number, extra: { combinedBom?: BomPlacement; includeToc?: boolean; productTemplateId?: string } = {}) =>
    call<{ proposal: Proposal }>('PUT', `/proposals/${id}/pages`, { pages, includeGeneratedCover, ...extra }, lock),
  products: () => call<{ items: ProductTemplate[] }>('GET', '/product-templates'),
  product: (id: string) => call<{ template: ProductTemplate }>('GET', `/product-templates/${id}`),
  createProduct: (body: Partial<ProductTemplate> & { productTemplateId: string; copyFrom?: string }) => call<{ template: ProductTemplate }>('POST', '/product-templates', body),
  updateProduct: (id: string, body: Partial<ProductTemplate> & { expectedUpdatedAt?: string }) => call<{ template: ProductTemplate }>('PUT', `/product-templates/${id}`, body),
  setBom: (id: string, lines: BomLine[], source: { fileName: string; sheet?: string }, version?: number) =>
    call<{ lines: BomLine[] }>('PUT', `/templates/${id}/bom`, { lines, source, version }),
  appendix: (id: string) => call<{ items: AppendixDoc[] }>('GET', `/proposals/${id}/appendix`),
  appendixUploadUrl: (id: string) => call<{ uploadKey: string; url: string }>('POST', `/proposals/${id}/appendix/upload-url`),
  createAppendix: (id: string, body: { kind: 'upload' | 'text'; title: string; text?: string; uploadKey?: string }) =>
    call<{ doc: AppendixDoc }>('POST', `/proposals/${id}/appendix`, body),
  updateAppendix: (id: string, docId: string, body: { title?: string; text?: string; uploadKey?: string; expectedVersion?: number }) =>
    call<{ doc: AppendixDoc }>('PUT', `/proposals/${id}/appendix/${docId}`, body),
  appendixUrl: (id: string, docId: string, v: number) => call<{ url: string; pageCount: number }>('GET', `/proposals/${id}/appendix/${docId}/versions/${v}/url`),
  proposalTemplates: () => call<{ items: ProposalTemplate[] }>('GET', '/proposal-templates'),
  proposalTemplate: (id: string) => call<{ template: ProposalTemplate }>('GET', `/proposal-templates/${id}`),
  createProposalTemplate: (body: { templateSetId: string; name: string; description?: string; copyFrom?: string }) =>
    call<{ template: ProposalTemplate }>('POST', '/proposal-templates', body),
  updateProposalTemplate: (id: string, body: { name?: string; description?: string; rules?: SelectionRule[]; expectedUpdatedAt?: string }) =>
    call<{ template: ProposalTemplate }>('PUT', `/proposal-templates/${id}`, body),
  getProposal: (id: string) => call<ProposalDetail>('GET', `/proposals/${id}`),
  heartbeat: (id: string) => call('POST', `/proposals/${id}/presence`),
  saveIntake: (id: string, answers: IntakeAnswers, lock: number) => call<{ proposal: Proposal; answers: IntakeAnswers }>('PUT', `/proposals/${id}/intake`, { answers }, lock),
  selection: (id: string) =>
    call<
      SelectionResult & {
        pages: PageRef[];
        diff: { added: string[]; removed: string[]; changed: string[] };
        intakeErrors: { key: string; message: string }[];
      }
    >('POST', `/proposals/${id}/selection`),
  setProjectNumber: (id: string, projectNumber: string, lock: number) =>
    call<{ proposal: Proposal }>('PUT', `/proposals/${id}/project-number`, { projectNumber }, lock),
  setStatus: (id: string, status: ProposalStatus, lock: number) => call<{ proposal: Proposal }>('PUT', `/proposals/${id}/status`, { status }, lock),
  compile: (id: string, lock: number) => call<{ jobId: string; version: number; proposal: Proposal }>('POST', `/proposals/${id}/compile`, {}, lock),
  job: (jobId: string) => call<CompileJob & { url?: string }>('GET', `/jobs/${jobId}`),
  versions: (id: string) => call<{ items: ProposalVersion[] }>('GET', `/proposals/${id}/versions`),
  audit: (id: string) => call<{ items: { action: string; userName: string; at: string; detail?: unknown }[] }>('GET', `/proposals/${id}/audit`),
  download: (id: string, v: number) => call<{ url: string; pageCount: number }>('GET', `/proposals/${id}/versions/${v}/download`),
  intakeSnapshot: (id: string, v: number) => call<{ answers: IntakeAnswers }>('GET', `/proposals/${id}/versions/${v}/intake`),
  extract: (id: string, v: number, body: { templateIds?: string[]; ranges?: { from: number; to: number }[] }) =>
    call<{ url: string }>('POST', `/proposals/${id}/versions/${v}/extract`, body),
  templates: (includeRetired = false) => call<{ items: TemplateMeta[] }>('GET', `/templates${includeRetired ? '?includeRetired=true' : ''}`),
  template: (id: string) => call<{ template: TemplateMeta; versions: TemplateVersion[] }>('GET', `/templates/${id}`),
  templateUrl: (id: string, v: number) => call<{ url: string; sha256: string; pageCount: number }>('GET', `/templates/${id}/versions/${v}/url`),
  templateUploadUrl: () => call<{ uploadKey: string; url: string }>('POST', '/templates/upload-url'),
  registerTemplate: (
    body: Partial<TemplateMeta> & {
      uploadKey?: string;
      pages?: { from: 'template' | 'upload'; v?: number; uploadKey?: string; p: number }[];
      mode?: 'new' | 'update';
      link?: { templateSetId: string; description?: string; match?: 'all' | 'any' | 'always'; conditions?: Condition[]; pages?: string };
    },
  ) => call<{ template: TemplateMeta; linkedRule?: SelectionRule }>('POST', '/templates', body),
  updateTemplate: (id: string, body: Partial<Omit<TemplateMeta, 'groupId'>> & { groupId?: string | null }) => call<{ template: TemplateMeta }>('PATCH', `/templates/${id}`, body),
  groups: () => call<{ items: SectionGroup[]; categories: string[] }>('GET', '/library/groups'),
  createGroup: (body: { name: string; category: string; parentId?: string }) => call<{ group: SectionGroup }>('POST', '/library/groups', body),
  updateGroup: (id: string, body: Partial<Pick<SectionGroup, 'name' | 'category' | 'order'>> & { parentId?: string | null }) =>
    call<{ group: SectionGroup }>('PUT', `/library/groups/${id}`, body),
  saveCategories: (categories: string[], renames: { from: string; to: string }[] = []) => call<{ categories: string[] }>('PUT', '/library/categories', { categories, renames }),
  deleteGroup: (id: string) => call<{ ok: true }>('DELETE', `/library/groups/${id}`),
  users: () => call<{ items: AppUser[] }>('GET', '/users'),
  createUser: (body: { email: string; name?: string; role: Role; sendEmail?: boolean }) => call<{ user: AppUser; temporaryPassword: string }>('POST', '/users', body),
  setUserRole: (username: string, role: Role) => call<{ ok: true }>('PUT', `/users/${encodeURIComponent(username)}/role`, { role }),
  setUserEnabled: (username: string, enabled: boolean) => call<{ ok: true }>('PUT', `/users/${encodeURIComponent(username)}/enabled`, { enabled }),
  userActivity: (username: string) => call<{ items: UserActivity[]; lastSeenAt?: string }>('GET', `/users/${encodeURIComponent(username)}/activity`),
  resetPassword: (username: string) => call<{ temporaryPassword: string }>('POST', `/users/${encodeURIComponent(username)}/reset-password`),
  rules: () => call<{ ruleSet: RuleSet }>('GET', '/rules'),
};

/** Template bytes are immutable per version; cache them in memory and IndexedDB by sha256. */
const mem = new Map<string, Uint8Array>();

function idb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open('proposal-templates', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('pdf');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet(key: string): Promise<Uint8Array | undefined> {
  const db = await idb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const r = db.transaction('pdf').objectStore('pdf').get(key);
      r.onsuccess = () => resolve(r.result as Uint8Array | undefined);
      r.onerror = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

async function idbPut(key: string, value: Uint8Array): Promise<void> {
  const db = await idb();
  if (!db) return;
  try {
    db.transaction('pdf', 'readwrite').objectStore('pdf').put(value, key);
  } catch {
    /* cache is best effort */
  }
}

export async function templateBytes(templateId: string, version: number): Promise<Uint8Array> {
  const memKey = `${templateId}@${version}`;
  const hit = mem.get(memKey);
  if (hit) return hit;
  const { url, sha256 } = await api.templateUrl(templateId, version);
  let bytes = await idbGet(sha256);
  if (!bytes) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not download ${templateId} v${version}`);
    bytes = new Uint8Array(await res.arrayBuffer());
    void idbPut(sha256, bytes);
  }
  mem.set(memKey, bytes);
  return bytes;
}

/** Bytes for any layout source: a library template or this proposal's appendix document. */
export async function sourceBytes(proposalId: string, src: string, v: number): Promise<Uint8Array> {
  if (!src.startsWith(APPENDIX_PREFIX)) return templateBytes(src, v);
  const memKey = `${proposalId}/${src}@${v}`;
  const hit = mem.get(memKey);
  if (hit) return hit;
  const { url } = await api.appendixUrl(proposalId, src.slice(APPENDIX_PREFIX.length), v);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not download appendix ${src} v${v}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  mem.set(memKey, bytes);
  return bytes;
}

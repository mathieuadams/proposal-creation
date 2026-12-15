/** DynamoDB single-table key helpers shared by the API and the compile worker. */
export const pad = (n: number, width = 4) => String(n).padStart(width, '0');

export const keys = {
  proposal: (id: string) => ({ PK: `PROP#${id}`, SK: 'META' }),
  intake: (id: string) => ({ PK: `PROP#${id}`, SK: 'INTAKE' }),
  version: (id: string, v: number) => ({ PK: `PROP#${id}`, SK: `VER#${pad(v)}` }),
  audit: (id: string, ts: string, user: string) => ({ PK: `PROP#${id}`, SK: `AUDIT#${ts}#${user}` }),
  presence: (id: string, user: string) => ({ PK: `PROP#${id}`, SK: `PRESENCE#${user}` }),
  template: (id: string) => ({ PK: `TPL#${id}`, SK: 'META' }),
  templateVersion: (id: string, v: number) => ({ PK: `TPL#${id}`, SK: `VER#${pad(v)}` }),
  rules: (v: number) => ({ PK: 'RULES', SK: `VER#${pad(v)}` }),
  rulesActive: () => ({ PK: 'RULES', SK: 'ACTIVE' }),
  job: (id: string) => ({ PK: `JOB#${id}`, SK: 'META' }),
  proposalTemplate: (id: string) => ({ PK: `PSET#${id}`, SK: 'META' }),
  client: (id: string) => ({ PK: `CLIENT#${id}`, SK: 'META' }),
  productTemplate: (id: string) => ({ PK: `PTPL#${id}`, SK: 'META' }),
  project: (clientId: string, projectId: string) => ({ PK: `CLIENT#${clientId}`, SK: `PROJ#${projectId}` }),
  schema: (v: number) => ({ PK: 'SCHEMA', SK: `VER#${pad(v)}` }),
  schemaActive: () => ({ PK: 'SCHEMA', SK: 'ACTIVE' }),
  appendix: (proposalId: string, docId: string) => ({ PK: `PROP#${proposalId}`, SK: `APPX#${docId}` }),
  userActivity: (email: string, ts: string) => ({ PK: `USERACT#${email.toLowerCase()}`, SK: `A#${ts}` }),
  userSeen: (email: string) => ({ PK: `USERACT#${email.toLowerCase()}`, SK: 'SEEN' }),
  libraryCategories: () => ({ PK: 'LIBCATS', SK: 'META' }),
  sectionGroup: (id: string) => ({ PK: `LIBGROUP#${id}`, SK: 'META' }),
  counter: (year: number) => ({ PK: `COUNTER#${year}`, SK: 'COUNTER' }),
};

export const s3Keys = {
  template: (id: string, v: number) => `templates/${id}/v${v}/${id}.pdf`,
  compiled: (proposalId: string, v: number) => `proposals/${proposalId}/v${pad(v)}/proposal.pdf`,
  intakeSnapshot: (proposalId: string, v: number) => `proposals/${proposalId}/v${pad(v)}/intake.json`,
  extract: (proposalId: string, requestId: string) => `extracts/${proposalId}/${requestId}.pdf`,
  upload: (userId: string, id: string) => `uploads/${userId}/${id}.pdf`,
  appendix: (proposalId: string, docId: string, v: number) => `proposals/${proposalId}/appendix/${docId}/v${v}.pdf`,
};

/** Template ids are uppercase slugs like SDD-08-IGNITION. */
/** Proposal template ids, e.g. SCADA-PV. */
export const DEFAULT_TEMPLATE_SET = 'SCADA-PV';

export const TEMPLATE_ID_RE = /^[A-Z0-9][A-Z0-9-]{1,62}$/;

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
  counter: (year: number) => ({ PK: `COUNTER#${year}`, SK: 'COUNTER' }),
};

export const s3Keys = {
  template: (id: string, v: number) => `templates/${id}/v${v}/${id}.pdf`,
  compiled: (proposalId: string, v: number) => `proposals/${proposalId}/v${pad(v)}/proposal.pdf`,
  intakeSnapshot: (proposalId: string, v: number) => `proposals/${proposalId}/v${pad(v)}/intake.json`,
  extract: (proposalId: string, requestId: string) => `extracts/${proposalId}/${requestId}.pdf`,
  upload: (userId: string, id: string) => `uploads/${userId}/${id}.pdf`,
};

/** Template ids are uppercase slugs like SDD-08-IGNITION. */
export const TEMPLATE_ID_RE = /^[A-Z0-9][A-Z0-9-]{1,62}$/;

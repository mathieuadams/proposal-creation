export type FieldType = 'text' | 'textarea' | 'number' | 'date' | 'select' | 'multiselect';

export interface IntakeField {
  section: string;
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  options?: string[];
}

export interface IntakeSchema {
  formId: string;
  version: number;
  fields: IntakeField[];
}

export type IntakeAnswers = Record<string, string | number | string[] | null | undefined>;

/** Where an intake value came from. `extracted` is reserved for phase 4 (RFP extraction). */
export type AnswerSource = 'manual' | 'extracted';

export interface AnswerMeta {
  source: AnswerSource;
  pageRef?: string;
}

export type JsonLogic = boolean | number | string | null | JsonLogic[] | { [op: string]: JsonLogic };

export interface SelectionRule {
  id: string;
  description: string;
  when: JsonLogic;
  include: string[];
}

export interface RuleSet {
  version: number;
  rules: SelectionRule[];
}

export type TemplateKind = 'section' | 'component';

export interface TemplateMeta {
  templateId: string;
  title: string;
  kind: TemplateKind;
  category: string;
  owningTeam?: string;
  defaultOrder: number;
  latestVersion: number;
  status: 'active' | 'retired';
  pageCount?: number;
}

export interface TemplateVersion {
  templateId: string;
  version: number;
  s3Key: string;
  pageCount: number;
  sha256: string;
  uploadedBy: string;
  createdAt: string;
}

export interface SectionRef {
  templateId: string;
  templateVersion: number;
  order: number;
  source: 'rule' | 'manual';
  ruleIds?: string[];
}

export type ProposalStatus = 'Draft' | 'In review' | 'Issued' | 'Archived';

export interface Proposal {
  proposalId: string;
  number: string;
  name: string;
  status: ProposalStatus;
  ownerId: string;
  ownerName?: string;
  currentVersion: number;
  lockVersion: number;
  sections: SectionRef[];
  includeGeneratedCover: boolean;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface ProposalVersion {
  proposalId: string;
  version: number;
  intakeSnapshot: IntakeAnswers;
  sections: SectionRef[];
  includeGeneratedCover: boolean;
  compiledKey?: string;
  pageCount?: number;
  /** Page ranges (1-based, inclusive) of each section in the compiled PDF. */
  sectionPages?: { templateId: string; from: number; to: number }[];
  createdBy: string;
  createdAt: string;
}

export type JobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface CompileJob {
  jobId: string;
  proposalId: string;
  version: number;
  status: JobStatus;
  outputKey?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export type Role = 'Viewer' | 'Editor' | 'Admin';

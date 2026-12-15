export type FieldType = 'text' | 'textarea' | 'number' | 'date' | 'select' | 'multiselect';

export interface IntakeField {
  section: string;
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  options?: string[];
  /** Hidden fields stay valid on old proposals but are not shown or required. */
  hidden?: boolean;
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

export type ConditionOp = 'eq' | 'neq' | 'in' | 'gt' | 'gte' | 'lt' | 'lte' | 'filled' | 'empty';

/** One editable condition: "<field> <op> <value>". */
export interface Condition {
  field: string;
  op: ConditionOp;
  /** For `in`, a list; otherwise a single value. Ignored for filled/empty. */
  value?: string | number | string[];
}

export interface SelectionRule {
  id: string;
  description: string;
  /** Authoritative logic evaluated by the engine. Built from `conditions` when those are present. */
  when: JsonLogic;
  /** Editor form of the rule. Empty list + match "always" means the rule always fires. */
  conditions?: Condition[];
  match?: 'all' | 'any' | 'always';
  /** Library category the rule is filed under in Rule creation. */
  category?: string;
  /**
   * What the rule adds. Each entry is a template id ("SDD-08-IGNITION") or a template id
   * with a page subset ("SDD-07-ARCH:1-3,6"), pages counted inside that template.
   */
  include: string[];
}

export interface RuleSet {
  version: number;
  rules: SelectionRule[];
}

export type TemplateKind = 'section' | 'component';

/** Text-only sections are prose; engineering sections can carry a bill of materials. */
export type DocType = 'text' | 'engineering';

export interface BomLine {
  partNumber: string;
  manufacturer: string;
  description: string;
  qty: number;
  unit?: string;
  /** Major component (equipment) vs. materials and accessories. From the spreadsheet, else by description. */
  major?: boolean;
}

export type BomPlacement = 'none' | 'top' | 'appendix';

export interface TemplateMeta {
  templateId: string;
  title: string;
  kind: TemplateKind;
  category: string;
  /** Library section this subsection belongs to (see SectionGroup). */
  groupId?: string;
  owningTeam?: string;
  docType?: DocType;
  /**
   * How many units of this section's BOM a proposal needs: the sum of these numeric intake
   * fields (e.g. pvFneCount + bessFneCount). No fields = 1 unit.
   */
  bomMultiplierFields?: string[];
  /** Name of one unit, e.g. "MET station" or "FNE" (used in the BOM roll-up). */
  bomUnitName?: string;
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
  /** Engineering sections: parts this section's design calls for. */
  bom?: BomLine[];
  /** Where the BOM came from (the imported spreadsheet). */
  bomSource?: BomSource;
}

export interface BomSource {
  fileName: string;
  sheet?: string;
  rows: number;
  importedBy?: string;
  importedAt?: string;
}

export interface SectionRef {
  templateId: string;
  templateVersion: number;
  order: number;
  source: 'rule' | 'manual';
  ruleIds?: string[];
  /** 1-based pages of the template to use, in order. Undefined = every page. */
  pages?: number[];
}

/**
 * One page of the proposal layout. `src` is a library template id, or "APPX:<docId>" for a
 * proposal-only appendix document. `p` is the 1-based page inside that source version.
 */
export interface PageRef {
  src: string;
  v: number;
  p: number;
  /** Rule ids that put this page in, or "manual". Display only. */
  r?: string;
}

/** A contiguous run of pages from one source, used for labels, extract and section ranges. */
export interface PageBlock {
  src: string;
  v: number;
  from: number;
  to: number;
  pages: number[];
}

/** A named proposal template: its own mapping rules from intake answers to template pages. */
export interface ProposalTemplate {
  templateSetId: string;
  name: string;
  description?: string;
  ruleSet: RuleSet;
  updatedAt: string;
  updatedBy: string;
}

export type AppendixKind = 'upload' | 'text';

/** A document that belongs to one proposal only (not the shared library). */
export interface AppendixDoc {
  docId: string;
  title: string;
  kind: AppendixKind;
  version: number;
  s3Key: string;
  pageCount: number;
  /** Source text for kind "text" (lightweight markdown). */
  text?: string;
  updatedAt: string;
  updatedBy: string;
}

export const APPENDIX_PREFIX = 'APPX:';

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
  /** Proposal template whose rules drive selection. */
  templateSetId: string;
  /** Product template (e.g. Tier 2) the proposal started from. */
  productTemplateId?: string;
  /** Where the combined bill of materials goes when compiling. */
  combinedBom?: BomPlacement;
  clientId?: string;
  clientName?: string;
  projectId?: string;
  projectName?: string;
  /** Project number typed in by the user; used to name BOM files. */
  projectNumber?: string;
  /** @deprecated superseded by `pages`; kept for proposals created before page layouts. */
  sections: SectionRef[];
  /** The proposal layout, page by page. */
  pages: PageRef[];
  includeGeneratedCover: boolean;
  /** Generated table of contents after the cover. */
  includeToc?: boolean;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface ProposalVersion {
  proposalId: string;
  version: number;
  intakeSnapshot: IntakeAnswers;
  sections: SectionRef[];
  pages: PageRef[];
  templateSetId?: string;
  combinedBom?: BomPlacement;
  includeGeneratedCover: boolean;
  includeToc?: boolean;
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

/** A product package (e.g. Tier 1 / 2 / 3): an ordered set of sections a proposal starts from. */
export interface ProductTemplate {
  productTemplateId: string;
  name: string;
  description?: string;
  /** Sections in order; `pages` limits to some pages of that section. */
  sections: { templateId: string; pages?: number[] }[];
  /** Rule set suggested for proposals made from this template. */
  ruleSetId?: string;
  combinedBom?: BomPlacement;
  updatedAt: string;
  updatedBy: string;
}

export interface Client {
  clientId: string;
  name: string;
  createdAt: string;
  createdBy: string;
}

export interface Project {
  projectId: string;
  clientId: string;
  name: string;
  location?: string;
  createdAt: string;
  createdBy: string;
}

export interface FeedItem {
  proposalId: string;
  action: string;
  userName: string;
  at: string;
  detail?: unknown;
  number?: string;
  name?: string;
  clientName?: string;
}

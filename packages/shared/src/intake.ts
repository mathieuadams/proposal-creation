import schemaJson from './intake-schema.json';
import type { IntakeAnswers, IntakeSchema } from './types';

export const intakeSchema = schemaJson as IntakeSchema;

/** Intake form sections, in display order. */
export const SECTION_LABELS: Record<string, string> = {
  header: 'Proposal',
  general: 'General information',
  utility: 'Utility and interconnection',
  pv: 'PV',
  bess: 'BESS',
  fne: 'Field network enclosures (FNE)',
  met: 'MET stations',
  meters: 'Metering',
  scada: 'SCADA system',
  scadaFunctions: 'SCADA functionality requirements',
  project: 'Other project details',
};

/** Where each built-in field lives; used to move fields saved under the old single "project" section. */
export const SECTION_FOR_KEY: Record<string, string> = {
  'proposalType': 'header',
  'proposalDueDate': 'header',
  'projectName': 'general',
  'siteType': 'general',
  'mwRating': 'general',
  'projectOwner': 'general',
  'opportunityOwner': 'general',
  'siteLocation': 'general',
  'ntpDate': 'general',
  'constructionStartDate': 'general',
  'mechanicalCompletionDate': 'general',
  'equipmentDeliveryDate': 'general',
  'codDate': 'general',
  'interconnectionUtility': 'utility',
  'interconnectionVoltage': 'utility',
  'poiCapacityMw': 'utility',
  'collectionVoltage': 'utility',
  'offtaker': 'utility',
  'caisoControlArea': 'utility',
  'nriProjectNumber': 'utility',
  'weimEdam': 'utility',
  'ppcModeling': 'utility',
  'pvInverterModel': 'pv',
  'pvInverterCapacityMw': 'pv',
  'trackerType': 'pv',
  'trackerMakeModel': 'pv',
  'monofacial': 'pv',
  'thinFilm': 'pv',
  'bessInverterModel': 'bess',
  'bessMakeModel': 'bess',
  'pvFneCount': 'fne',
  'pvFneSwitchSpeed': 'fne',
  'bessFneCount': 'fne',
  'fneBackupHours': 'fne',
  'metStationCount': 'met',
  'metSensors': 'met',
  'metBackupHours': 'met',
  'soilingStation': 'met',
  'meterRequirements': 'meters',
  'backupMeter': 'meters',
  'meterCabinetLocation': 'meters',
  'dynamicLossCompensation': 'meters',
  'hmiPreference': 'scada',
  'scadaCabinetLocation': 'scada',
  'scadaCabinetBackup': 'scada',
  'redundancyRequired': 'scada',
  'nercCip': 'scada'
};

/** Sections that only apply to some site types (by the "type of site" answer). */
const SITE_SECTIONS: Record<string, string[]> = {
  pv: ['PV', 'Hybrid', 'Co-located', 'Other'],
  bess: ['BESS', 'Hybrid', 'Co-located', 'Other'],
};

/** Whether a section applies to these answers (PV and BESS sections follow the site type; unknown type shows both). */
export function sectionVisible(section: string, answers: IntakeAnswers): boolean {
  const allowed = SITE_SECTIONS[section];
  const site = answers.siteType;
  if (!allowed || site === undefined || site === null || site === '') return true;
  return allowed.includes(String(site));
}

/** Move built-in fields still filed under the old "project" section into their new sections. */
export function migrateSections(schema: IntakeSchema): IntakeSchema {
  if (!schema.fields.some((f) => f.section === 'project' && SECTION_FOR_KEY[f.key])) return schema;
  const fields = schema.fields.map((f) => (f.section === 'project' && SECTION_FOR_KEY[f.key] ? { ...f, section: SECTION_FOR_KEY[f.key]! } : f));
  const order = Object.keys(SECTION_LABELS);
  const rank = (s: string) => (order.indexOf(s) < 0 ? order.length : order.indexOf(s));
  const builtIn = new Map(intakeSchema.fields.map((f, i) => [f.key, i]));
  fields.sort((a, b) => rank(a.section) - rank(b.section) || (builtIn.get(a.key) ?? 1e6) - (builtIn.get(b.key) ?? 1e6));
  return { ...schema, fields };
}

export interface FieldError {
  key: string;
  message: string;
}

/**
 * Validate answers against the schema. Unknown keys are rejected so the stored
 * snapshot always matches the schema. `requireAll` enforces required fields
 * (used before selection/compile; drafts may be incomplete).
 */
export function validateIntake(answers: IntakeAnswers, opts: { requireAll?: boolean; schema?: IntakeSchema } = {}): FieldError[] {
  const schema = opts.schema ?? intakeSchema;
  const errors: FieldError[] = [];
  const known = new Map(schema.fields.map((f) => [f.key, f]));
  for (const key of Object.keys(answers)) {
    if (!known.has(key)) errors.push({ key, message: 'Unknown field' });
  }
  for (const f of schema.fields) {
    const v = answers[f.key];
    const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
    if (empty) {
      if (opts.requireAll && f.required && !f.hidden && sectionVisible(f.section, answers)) errors.push({ key: f.key, message: `${f.label} is required` });
      continue;
    }
    switch (f.type) {
      case 'number':
        if (!Number.isFinite(Number(v))) errors.push({ key: f.key, message: `${f.label} must be a number` });
        else if (Number(v) < 0) errors.push({ key: f.key, message: `${f.label} cannot be negative` });
        break;
      case 'date':
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) errors.push({ key: f.key, message: `${f.label} must be a date (YYYY-MM-DD)` });
        break;
      case 'select':
        if (f.options && !f.options.includes(String(v))) errors.push({ key: f.key, message: `${f.label}: "${String(v)}" is not an allowed value` });
        break;
      case 'multiselect':
        if (!Array.isArray(v)) errors.push({ key: f.key, message: `${f.label} must be a list` });
        else if (f.options) {
          const bad = v.filter((x) => !f.options!.includes(String(x)));
          if (bad.length) errors.push({ key: f.key, message: `${f.label}: ${bad.join(', ')} not allowed` });
        }
        break;
      default:
        if (typeof v !== 'string') errors.push({ key: f.key, message: `${f.label} must be text` });
        else if (v.length > 4000) errors.push({ key: f.key, message: `${f.label} is too long` });
    }
  }
  return errors;
}

/** Normalise number fields to numbers so rules and storage see consistent types. */
export function normaliseIntake(answers: IntakeAnswers, schema: IntakeSchema = intakeSchema): IntakeAnswers {
  const out: IntakeAnswers = {};
  const known = new Map(schema.fields.map((f) => [f.key, f]));
  for (const [k, v] of Object.entries(answers)) {
    const f = known.get(k);
    if (!f) continue;
    if (v === '' || v === undefined) continue;
    out[k] = f.type === 'number' && v !== null ? Number(v) : v;
  }
  return out;
}

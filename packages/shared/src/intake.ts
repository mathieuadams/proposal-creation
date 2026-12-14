import schemaJson from './intake-schema.json';
import type { IntakeAnswers, IntakeSchema } from './types';

export const intakeSchema = schemaJson as IntakeSchema;

export const SECTION_LABELS: Record<string, string> = {
  header: 'Proposal',
  general: 'General information',
  project: 'Project information',
  scadaFunctions: 'SCADA functionality requirements',
};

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
      if (opts.requireAll && f.required && !f.hidden) errors.push({ key: f.key, message: `${f.label} is required` });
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

import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { keys, type FieldType, type IntakeField, type IntakeSchema } from '@proposal/shared';
import { ddb, env, nowIso } from '../lib/aws';
import { requireRole, type User } from '../lib/auth';
import { badRequest, conflict, json, parseBody, type Event, type Result } from '../lib/http';
import { getSchema } from '../lib/repo';

const TYPES: FieldType[] = ['text', 'textarea', 'number', 'date', 'select', 'multiselect'];
const KEY_RE = /^[a-zA-Z][a-zA-Z0-9]{1,40}$/;

export async function get(): Promise<Result> {
  return json(200, await getSchema(true));
}

/** Validate an edited field list. Existing fields cannot be deleted (hide them instead) or change key. */
export function normaliseFields(raw: unknown, current: IntakeSchema): IntakeField[] {
  if (!Array.isArray(raw) || raw.length > 400) throw badRequest('fields must be an array (max 400)');
  const seen = new Set<string>();
  const fields = raw.map((f: Partial<IntakeField>, i): IntakeField => {
    const key = String(f?.key ?? '').trim();
    if (!KEY_RE.test(key)) throw badRequest(`Field ${i + 1}: key must be letters and digits, starting with a letter (e.g. meterType)`);
    if (seen.has(key)) throw badRequest(`Field key ${key} is used twice`);
    seen.add(key);
    const label = String(f.label ?? '').trim().slice(0, 300);
    if (!label) throw badRequest(`Field ${key}: label is required`);
    const type = f.type as FieldType;
    if (!TYPES.includes(type)) throw badRequest(`Field ${key}: type must be one of ${TYPES.join(', ')}`);
    const section = String(f.section ?? '').trim().slice(0, 60) || 'project';
    let options: string[] | undefined;
    if (type === 'select' || type === 'multiselect') {
      options = (Array.isArray(f.options) ? f.options : []).map((o) => String(o).trim()).filter(Boolean);
      options = [...new Set(options)];
      if (!options.length) throw badRequest(`Field ${key}: add at least one option`);
    }
    return { section, key, label, type, required: Boolean(f.required), ...(options ? { options } : {}), ...(f.hidden ? { hidden: true } : {}) };
  });
  const missing = current.fields.filter((f) => !seen.has(f.key)).map((f) => f.key);
  if (missing.length) throw badRequest(`Fields cannot be deleted because old proposals use them; hide them instead: ${missing.join(', ')}`);
  return fields;
}

export async function put(event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const b = parseBody<{ fields?: unknown; expectedVersion?: number }>(event);
  const current = await getSchema(true);
  if (b.expectedVersion !== undefined && Number(b.expectedVersion) !== current.version) {
    throw conflict('The fields were changed by someone else; reload and try again');
  }
  const schema: IntakeSchema = { formId: current.formId, version: current.version + 1, fields: normaliseFields(b.fields, current) };
  const ts = nowIso();
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          { Put: { TableName: env.table, Item: { ...keys.schema(schema.version), schema, savedBy: user.name, savedAt: ts }, ConditionExpression: 'attribute_not_exists(PK)' } },
          { Put: { TableName: env.table, Item: { ...keys.schemaActive(), version: schema.version, savedBy: user.name, savedAt: ts } } },
        ],
      }),
    );
  } catch (e) {
    if ((e as { name?: string }).name === 'TransactionCanceledException') throw conflict('Someone saved the fields at the same time; reload and try again');
    throw e;
  }
  await getSchema(true);
  return json(200, schema);
}

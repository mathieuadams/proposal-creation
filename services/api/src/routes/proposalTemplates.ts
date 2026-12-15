import { PutCommand } from '@aws-sdk/lib-dynamodb';
import {
  buildWhen,
  intakeSchema,
  keys,
  libraryCategory,
  parseInclude,
  type Condition,
  type ConditionOp,
  type ProposalTemplate,
  type RuleSet,
  type SelectionRule,
} from '@proposal/shared';
import { ddb, env, nowIso } from '../lib/aws';
import { requireRole, type User } from '../lib/auth';
import { badRequest, conflict, json, parseBody, type Event, type Result } from '../lib/http';
import { getProposalTemplate, getSchema, listProposalTemplates } from '../lib/repo';

export const fieldKeys = async () => new Set((await getSchema()).fields.map((f) => f.key));

const SET_ID_RE = /^[A-Z0-9][A-Z0-9-]{1,40}$/;
const OPS: ConditionOp[] = ['eq', 'neq', 'in', 'gt', 'gte', 'lt', 'lte', 'filled', 'empty'];

/** Validate rules coming from the editor and rebuild `when` from their conditions. */
export function normaliseRules(raw: unknown, fields: Set<string> = new Set(intakeSchema.fields.map((f) => f.key))): SelectionRule[] {
  if (!Array.isArray(raw) || raw.length > 500) throw badRequest('rules must be an array (max 500)');
  const ids = new Set<string>();
  return raw.map((r: Partial<SelectionRule>, i) => {
    const id = String(r?.id ?? '').trim();
    if (!id || ids.has(id) || id.length > 60) throw badRequest(`Rule ${i + 1}: id is required and must be unique`);
    ids.add(id);
    const match = r.match === 'any' || r.match === 'always' ? r.match : 'all';
    const conditions: Condition[] = (Array.isArray(r.conditions) ? r.conditions : []).map((c: Partial<Condition>) => {
      if (!c || !fields.has(String(c.field))) throw badRequest(`Rule ${id}: unknown intake field ${String(c?.field)}`);
      if (!OPS.includes(c.op as ConditionOp)) throw badRequest(`Rule ${id}: unknown operator ${String(c.op)}`);
      return { field: String(c.field), op: c.op as ConditionOp, ...(c.value !== undefined ? { value: c.value } : {}) };
    });
    if (match !== 'always' && !conditions.length) throw badRequest(`Rule ${id}: add a condition or set it to "always"`);
    const include = (Array.isArray(r.include) ? r.include : []).map(String).map((x) => x.trim()).filter(Boolean);
    if (!include.length) throw badRequest(`Rule ${id}: include at least one template`);
    for (const inc of include) {
      try {
        parseInclude(inc);
      } catch (e) {
        throw badRequest(`Rule ${id}: ${(e as Error).message}`);
      }
    }
    const category = r.category ? libraryCategory(String(r.category)) : undefined;
    return { id, description: String(r.description ?? '').slice(0, 300), ...(category ? { category } : {}), match, conditions, when: buildWhen(conditions, match), include };
  });
}

export async function list(): Promise<Result> {
  return json(200, { items: await listProposalTemplates() });
}

export async function get(id: string): Promise<Result> {
  return json(200, { template: await getProposalTemplate(id) });
}

async function put(t: ProposalTemplate, expectedUpdatedAt?: string): Promise<void> {
  await ddb
    .send(
      new PutCommand({
        TableName: env.table,
        Item: { ...keys.proposalTemplate(t.templateSetId), GSI2PK: 'PSET', GSI2SK: t.name.toLowerCase(), ...t },
        ...(expectedUpdatedAt
          ? { ConditionExpression: 'attribute_not_exists(PK) OR updatedAt = :u', ExpressionAttributeValues: { ':u': expectedUpdatedAt } }
          : {}),
      }),
    )
    .catch((e: { name?: string }) => {
      if (e.name === 'ConditionalCheckFailedException') throw conflict('This proposal template was changed by someone else; reload and try again');
      throw e;
    });
}

/** Create a proposal template, optionally copying another one's rules. */
export async function create(event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const b = parseBody<{ templateSetId?: string; name?: string; description?: string; copyFrom?: string }>(event);
  const templateSetId = String(b.templateSetId ?? '').toUpperCase();
  if (!SET_ID_RE.test(templateSetId)) throw badRequest('id must be uppercase letters, digits and dashes (e.g. SCADA-BESS)');
  const name = String(b.name ?? '').trim().slice(0, 120);
  if (!name) throw badRequest('name is required');
  try {
    await getProposalTemplate(templateSetId);
    throw conflict(`Proposal template ${templateSetId} already exists`);
  } catch (e) {
    if ((e as { status?: number }).status !== 404) throw e;
  }
  const base: RuleSet = b.copyFrom ? (await getProposalTemplate(b.copyFrom)).ruleSet : { version: 1, rules: [] };
  const t: ProposalTemplate = {
    templateSetId,
    name,
    description: String(b.description ?? '').slice(0, 500),
    ruleSet: { version: 1, rules: base.rules },
    updatedAt: nowIso(),
    updatedBy: user.name,
  };
  await put(t);
  return json(201, { template: t });
}

/** Save edited mapping rules (and name/description). `expectedUpdatedAt` guards concurrent edits. */
export async function update(id: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const current = await getProposalTemplate(id);
  const b = parseBody<{ name?: string; description?: string; rules?: unknown; expectedUpdatedAt?: string }>(event);
  const t: ProposalTemplate = {
    ...current,
    name: String(b.name ?? current.name).trim().slice(0, 120) || current.name,
    description: String(b.description ?? current.description ?? '').slice(0, 500),
    ruleSet: b.rules !== undefined ? { version: current.ruleSet.version + 1, rules: normaliseRules(b.rules, await fieldKeys()) } : current.ruleSet,
    updatedAt: nowIso(),
    updatedBy: user.name,
  };
  await put(t, b.expectedUpdatedAt ?? current.updatedAt);
  return json(200, { template: t });
}

/** Append one rule to a proposal template (used by "link to intake form" on upload). */
export async function addRule(id: string, rule: Partial<SelectionRule>, user: User): Promise<ProposalTemplate> {
  const current = await getProposalTemplate(id);
  const [normalised] = normaliseRules([rule], await fieldKeys());
  const rules = [...current.ruleSet.rules.filter((r) => r.id !== normalised!.id), normalised!];
  const t: ProposalTemplate = { ...current, ruleSet: { version: current.ruleSet.version + 1, rules }, updatedAt: nowIso(), updatedBy: user.name };
  await put(t, current.updatedAt);
  return t;
}

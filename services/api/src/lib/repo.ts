import { GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  APPENDIX_PREFIX,
  DEFAULT_TEMPLATE_SET,
  defaultRules,
  intakeSchema,
  migrateSections,
  keys,
  pad,
  type AppendixDoc,
  type IntakeSchema,
  type Proposal,
  type ProposalTemplate,
  type ProposalVersion,
  type RuleSet,
  type TemplateMeta,
  type TemplateVersion,
} from '@proposal/shared';
import { ddb, env, nowIso } from './aws';
import { badRequest, notFound } from './http';
import type { User } from './auth';

const KEY_ATTRS = ['PK', 'SK', 'GSI1PK', 'GSI1SK', 'GSI2PK', 'GSI2SK', 'ttl'];

export function clean<T>(item: Record<string, unknown> | undefined): T {
  if (!item) return item as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(item)) if (!KEY_ATTRS.includes(k)) out[k] = v;
  return out as T;
}

export async function getItem<T>(key: { PK: string; SK: string }): Promise<T | undefined> {
  const res = await ddb.send(new GetCommand({ TableName: env.table, Key: key }));
  return res.Item ? clean<T>(res.Item) : undefined;
}

export async function getProposal(id: string): Promise<Proposal> {
  const p = await getItem<Proposal>(keys.proposal(id));
  if (!p) throw notFound('Proposal');
  return p;
}

export async function getVersion(id: string, v: number): Promise<ProposalVersion> {
  const ver = await getItem<ProposalVersion>(keys.version(id, v));
  if (!ver) throw notFound('Proposal version');
  return ver;
}

export async function listTemplates(includeRetired = false): Promise<TemplateMeta[]> {
  const items: TemplateMeta[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: env.table,
        IndexName: 'GSI2',
        KeyConditionExpression: 'GSI2PK = :pk',
        ExpressionAttributeValues: { ':pk': 'TEMPLATE' },
        ExclusiveStartKey: start,
      }),
    );
    for (const it of res.Items ?? []) items.push(clean<TemplateMeta>(it));
    start = res.LastEvaluatedKey;
  } while (start);
  return includeRetired ? items : items.filter((t) => t.status !== 'retired');
}

export async function getTemplateVersion(id: string, v: number): Promise<TemplateVersion> {
  const tv = await getItem<TemplateVersion>(keys.templateVersion(id, v));
  if (!tv) throw notFound(`Template ${id} v${v}`);
  return tv;
}

export async function getActiveRules(): Promise<RuleSet> {
  const active = await getItem<{ version: number }>(keys.rulesActive());
  if (!active) return defaultRules;
  const rs = await getItem<{ ruleSet: RuleSet }>(keys.rules(active.version));
  return rs?.ruleSet ?? defaultRules;
}

export function proposalIndexAttrs(p: Pick<Proposal, 'ownerId' | 'updatedAt'>) {
  return { GSI1PK: `OWNER#${p.ownerId}`, GSI1SK: p.updatedAt, GSI2PK: 'PROPOSAL', GSI2SK: p.updatedAt };
}

export function templateIndexAttrs(t: Pick<TemplateMeta, 'defaultOrder' | 'templateId'>) {
  return { GSI2PK: 'TEMPLATE', GSI2SK: `${pad(t.defaultOrder, 6)}#${t.templateId}` };
}

const YEAR_S = 365 * 24 * 3600;

/** Per-user activity history (Users page). Kept one year. Never fails the request. */
export async function logActivity(user: User, action: string, opts: { target?: string; proposalId?: string; detail?: unknown } = {}): Promise<void> {
  if (!user.name.includes('@')) return;
  const ts = nowIso();
  await ddb
    .send(
      new PutCommand({
        TableName: env.table,
        Item: { ...keys.userActivity(user.name, ts), at: ts, action, ...opts, ttl: Math.floor(Date.now() / 1000) + YEAR_S },
      }),
    )
    .catch(() => undefined);
}

/** Remember when a user was last active (written at most every 5 minutes). */
export async function touchSeen(user: User): Promise<void> {
  if (!user.name.includes('@')) return;
  const now = nowIso();
  const cutoff = new Date(Date.now() - 5 * 60_000).toISOString();
  await ddb
    .send(
      new UpdateCommand({
        TableName: env.table,
        Key: keys.userSeen(user.name),
        UpdateExpression: 'SET lastSeenAt = :n, email = :e',
        ConditionExpression: 'attribute_not_exists(lastSeenAt) OR lastSeenAt < :c',
        ExpressionAttributeValues: { ':n': now, ':c': cutoff, ':e': user.name.toLowerCase() },
      }),
    )
    .catch(() => undefined);
}

export async function audit(proposalId: string, user: User, action: string, detail?: unknown): Promise<void> {
  await logActivity(user, action, { proposalId, detail });
  const ts = nowIso();
  await ddb.send(
    new PutCommand({
      TableName: env.table,
      // GSI2 "FEED" gives one time-ordered activity feed across all proposals.
      Item: { ...keys.audit(proposalId, ts, user.id), GSI2PK: 'FEED', GSI2SK: ts, proposalId, action, detail, userId: user.id, userName: user.name, at: ts },
    }),
  );
}

/** A proposal template (rule set). Falls back to the built-in default set when none is stored yet. */
export async function getProposalTemplate(id: string): Promise<ProposalTemplate> {
  const t = await getItem<ProposalTemplate>(keys.proposalTemplate(id));
  if (t) return t;
  if (id === DEFAULT_TEMPLATE_SET) {
    return {
      templateSetId: DEFAULT_TEMPLATE_SET,
      name: 'SCADA — PV/BESS (baseline)',
      description: 'Built-in baseline from the Walker sample pages',
      ruleSet: defaultRules,
      updatedAt: '1970-01-01T00:00:00.000Z',
      updatedBy: 'system',
    };
  }
  throw notFound('Proposal template');
}

export async function listProposalTemplates(): Promise<ProposalTemplate[]> {
  const res = await ddb.send(
    new QueryCommand({ TableName: env.table, IndexName: 'GSI2', KeyConditionExpression: 'GSI2PK = :pk', ExpressionAttributeValues: { ':pk': 'PSET' } }),
  );
  const items = (res.Items ?? []).map((i) => clean<ProposalTemplate>(i));
  if (!items.some((t) => t.templateSetId === DEFAULT_TEMPLATE_SET)) items.unshift(await getProposalTemplate(DEFAULT_TEMPLATE_SET));
  return items;
}

/** Page count of every source version a layout uses ("src@v" -> pages). Throws 400 on unknown sources. */
export async function sourcePageCounts(proposalId: string, refs: { src: string; v: number }[]): Promise<Map<string, number>> {
  const uniq = new Map<string, { src: string; v: number }>();
  for (const r of refs) uniq.set(`${r.src}@${r.v}`, r);
  const out = new Map<string, number>();
  await Promise.all(
    [...uniq.entries()].map(async ([k, r]) => {
      if (r.src.startsWith(APPENDIX_PREFIX)) {
        const doc = await getItem<AppendixDoc & { versions?: Record<string, number> }>(keys.appendix(proposalId, r.src.slice(APPENDIX_PREFIX.length)));
        const n = doc?.versions?.[String(r.v)];
        if (!n) throw badRequest(`Unknown appendix document ${r.src} v${r.v}`);
        out.set(k, n);
      } else {
        const tv = await getItem<TemplateVersion>(keys.templateVersion(r.src, r.v));
        if (!tv) throw badRequest(`Unknown template ${r.src} v${r.v}`);
        out.set(k, tv.pageCount);
      }
    }),
  );
  return out;
}

let schemaCache: { at: number; schema: IntakeSchema } | undefined;

/** The active intake schema (editable in the app); falls back to the built-in checklist. Cached 30 s per container. */
export async function getSchema(fresh = false): Promise<IntakeSchema> {
  if (!fresh && schemaCache && Date.now() - schemaCache.at < 30_000) return schemaCache.schema;
  const active = await getItem<{ version: number }>(keys.schemaActive());
  const stored = active ? await getItem<{ schema: IntakeSchema }>(keys.schema(active.version)) : undefined;
  // Stored schemas saved before the form was split into sections get their fields moved on read.
  const schema = stored?.schema ? migrateSections(stored.schema) : intakeSchema;
  schemaCache = { at: Date.now(), schema };
  return schema;
}

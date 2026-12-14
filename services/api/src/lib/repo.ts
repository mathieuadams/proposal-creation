import { GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { defaultRules, keys, pad, type Proposal, type ProposalVersion, type RuleSet, type TemplateMeta, type TemplateVersion } from '@proposal/shared';
import { ddb, env, nowIso } from './aws';
import { notFound } from './http';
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

export async function audit(proposalId: string, user: User, action: string, detail?: unknown): Promise<void> {
  const ts = nowIso();
  await ddb.send(
    new PutCommand({
      TableName: env.table,
      Item: { ...keys.audit(proposalId, ts, user.id), action, detail, userId: user.id, userName: user.name, at: ts },
    }),
  );
}

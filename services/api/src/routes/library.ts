import { DeleteCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'node:crypto';
import { keys, LIBRARY_CATEGORIES, pad, type LibraryCategory, type SectionGroup } from '@proposal/shared';
import { ddb, env, nowIso } from '../lib/aws';
import { requireRole, type User } from '../lib/auth';
import { badRequest, conflict, json, notFound, parseBody, type Event, type Result } from '../lib/http';
import { getItem, listTemplates } from '../lib/repo';

const indexAttrs = (g: SectionGroup) => ({ GSI2PK: 'LIBGROUP', GSI2SK: `${g.category}#${pad(g.order, 6)}#${g.groupId}` });

export async function listGroups(): Promise<SectionGroup[]> {
  const out: SectionGroup[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(
      new QueryCommand({ TableName: env.table, IndexName: 'GSI2', KeyConditionExpression: 'GSI2PK = :pk', ExpressionAttributeValues: { ':pk': 'LIBGROUP' }, ExclusiveStartKey: start }),
    );
    for (const it of r.Items ?? []) {
      const { PK: _a, SK: _b, GSI2PK: _c, GSI2SK: _d, ...g } = it;
      out.push(g as SectionGroup);
    }
    start = r.LastEvaluatedKey;
  } while (start);
  return out;
}

export async function getGroup(id: string): Promise<SectionGroup> {
  const g = await getItem<SectionGroup>(keys.sectionGroup(id));
  if (!g) throw notFound('Library section');
  return g;
}

function category(v: unknown): LibraryCategory {
  const c = String(v ?? '');
  if (!(LIBRARY_CATEGORIES as readonly string[]).includes(c)) throw badRequest(`category must be one of ${LIBRARY_CATEGORIES.join(', ')}`);
  return c as LibraryCategory;
}

export async function list(): Promise<Result> {
  return json(200, { items: await listGroups() });
}

export async function create(event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const b = parseBody<{ name?: string; category?: string; order?: number }>(event);
  const name = String(b.name ?? '').trim().slice(0, 80);
  if (!name) throw badRequest('name is required');
  const cat = category(b.category);
  const existing = await listGroups();
  if (existing.some((g) => g.category === cat && g.name.toLowerCase() === name.toLowerCase())) throw conflict(`${name} already exists in ${cat}`);
  const g: SectionGroup = {
    groupId: randomUUID(),
    name,
    category: cat,
    order: Number.isInteger(b.order) ? Number(b.order) : (existing.filter((x) => x.category === cat).length + 1) * 10,
    createdAt: nowIso(),
    createdBy: user.name,
  };
  await ddb.send(new PutCommand({ TableName: env.table, Item: { ...keys.sectionGroup(g.groupId), ...indexAttrs(g), ...g } }));
  return json(201, { group: g });
}

export async function update(id: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const g = await getGroup(id);
  const b = parseBody<{ name?: string; category?: string; order?: number }>(event);
  const next: SectionGroup = {
    ...g,
    ...(typeof b.name === 'string' && b.name.trim() ? { name: b.name.trim().slice(0, 80) } : {}),
    ...(b.category !== undefined ? { category: category(b.category) } : {}),
    ...(Number.isInteger(b.order) ? { order: Number(b.order) } : {}),
  };
  await ddb.send(new PutCommand({ TableName: env.table, Item: { ...keys.sectionGroup(id), ...indexAttrs(next), ...next } }));
  if (next.category !== g.category) {
    // Subsections follow their section into the new category.
    for (const t of (await listTemplates(true)).filter((x) => x.groupId === id)) {
      await ddb.send(
        new UpdateCommand({ TableName: env.table, Key: keys.template(t.templateId), UpdateExpression: 'SET category = :c', ExpressionAttributeValues: { ':c': next.category } }),
      );
    }
  }
  return json(200, { group: next });
}

export async function remove(id: string, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  await getGroup(id);
  const used = (await listTemplates(true)).filter((t) => t.groupId === id);
  if (used.length) throw conflict(`Move or retire its ${used.length} subsection(s) first`);
  await ddb.send(new DeleteCommand({ TableName: env.table, Key: keys.sectionGroup(id) }));
  return json(200, { ok: true });
}

import { DeleteCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'node:crypto';
import { descendantIds, keys, LIBRARY_CATEGORIES, pad, type LibraryCategory, type SectionGroup } from '@proposal/shared';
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

/** The admin-managed category list (defaults to the built-in list). */
export async function listCategories(): Promise<string[]> {
  const r = await getItem<{ categories: string[] }>(keys.libraryCategories());
  return r?.categories?.length ? r.categories : [...LIBRARY_CATEGORIES];
}

async function category(v: unknown): Promise<LibraryCategory> {
  const c = String(v ?? '').trim();
  const cats = await listCategories();
  if (!cats.includes(c)) throw badRequest(`category must be one of ${cats.join(', ')}`);
  return c;
}

export async function list(): Promise<Result> {
  const [items, categories] = await Promise.all([listGroups(), listCategories()]);
  return json(200, { items, categories });
}

const setTemplateCategory = (templateId: string, c: string) =>
  ddb.send(new UpdateCommand({ TableName: env.table, Key: keys.template(templateId), UpdateExpression: 'SET category = :c', ExpressionAttributeValues: { ':c': c } }));

/**
 * Save the category list (Admin). `rename` moves every section and subsection from one name to another;
 * a category can be removed only when nothing is filed under it.
 */
export async function saveCategories(event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const b = parseBody<{ categories?: unknown; renames?: { from?: string; to?: string }[] }>(event);
  if (!Array.isArray(b.categories)) throw badRequest('categories must be a list');
  const next = [...new Set(b.categories.map((c) => String(c).trim().slice(0, 60)).filter(Boolean))];
  if (!next.length || next.length > 40) throw badRequest('Keep between 1 and 40 categories');
  const before = await listCategories();
  const [groups, templates] = await Promise.all([listGroups(), listTemplates(true)]);
  const renames = (Array.isArray(b.renames) ? b.renames : [])
    .map((r) => ({ from: String(r?.from ?? '').trim(), to: String(r?.to ?? '').trim() }))
    .filter((r) => r.from && r.to && r.from !== r.to && before.includes(r.from));
  for (const r of renames) if (!next.includes(r.to)) throw badRequest(`${r.to} must be in the list`);
  const moved = new Set(renames.map((r) => r.from));
  for (const gone of before.filter((c) => !next.includes(c) && !moved.has(c))) {
    const used = groups.filter((g) => g.category === gone).length + templates.filter((t) => t.category === gone && t.status !== 'retired').length;
    if (used) throw conflict(`${gone} still holds ${used} section(s); move them first`);
  }
  for (const { from, to } of renames) {
    for (const g of groups.filter((x) => x.category === from)) {
      const ng = { ...g, category: to };
      await ddb.send(new PutCommand({ TableName: env.table, Item: { ...keys.sectionGroup(g.groupId), ...indexAttrs(ng), ...ng } }));
    }
    for (const t of templates.filter((x) => x.category === from)) await setTemplateCategory(t.templateId, to);
  }
  await ddb.send(new PutCommand({ TableName: env.table, Item: { ...keys.libraryCategories(), categories: next, updatedAt: nowIso(), updatedBy: user.name } }));
  return json(200, { categories: next });
}

/** Parent must exist, be in the same category, and not be the section itself or below it. */
async function parentOf(v: unknown, cat: string, self?: string, groups?: SectionGroup[]): Promise<string | undefined> {
  const id = v ? String(v) : '';
  if (!id) return undefined;
  const all = groups ?? (await listGroups());
  const p = all.find((g) => g.groupId === id);
  if (!p) throw badRequest('Parent section not found');
  if (p.category !== cat) throw badRequest('Parent section is in another category');
  if (self && descendantIds(all, self).has(id)) throw badRequest('A section cannot be placed inside itself');
  return id;
}

export async function create(event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const b = parseBody<{ name?: string; category?: string; parentId?: string; order?: number }>(event);
  const name = String(b.name ?? '').trim().slice(0, 80);
  if (!name) throw badRequest('name is required');
  const existing = await listGroups();
  const parent = b.parentId ? existing.find((g) => g.groupId === b.parentId) : undefined;
  const cat = parent ? parent.category : await category(b.category);
  const parentId = await parentOf(b.parentId, cat, undefined, existing);
  const siblings = existing.filter((x) => x.category === cat && (x.parentId ?? '') === (parentId ?? ''));
  if (siblings.some((g) => g.name.toLowerCase() === name.toLowerCase())) throw conflict(`${name} already exists here`);
  const g: SectionGroup = {
    groupId: randomUUID(),
    name,
    category: cat,
    ...(parentId ? { parentId } : {}),
    order: Number.isInteger(b.order) ? Number(b.order) : (siblings.length + 1) * 10,
    createdAt: nowIso(),
    createdBy: user.name,
  };
  await ddb.send(new PutCommand({ TableName: env.table, Item: { ...keys.sectionGroup(g.groupId), ...indexAttrs(g), ...g } }));
  return json(201, { group: g });
}

export async function update(id: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const g = await getGroup(id);
  const b = parseBody<{ name?: string; category?: string; parentId?: string | null; order?: number }>(event);
  const all = await listGroups();
  let cat = b.category !== undefined ? await category(b.category) : g.category;
  let parentId = g.parentId;
  if (b.parentId !== undefined) {
    const parent = b.parentId ? all.find((x) => x.groupId === b.parentId) : undefined;
    if (parent) cat = parent.category;
    parentId = await parentOf(b.parentId, cat, id, all);
  } else if (cat !== g.category) parentId = undefined; // moving to another category lifts it to the top level
  const next: SectionGroup = {
    ...g,
    ...(typeof b.name === 'string' && b.name.trim() ? { name: b.name.trim().slice(0, 80) } : {}),
    category: cat,
    ...(Number.isInteger(b.order) ? { order: Number(b.order) } : {}),
  };
  delete next.parentId;
  if (parentId) next.parentId = parentId;
  await ddb.send(new PutCommand({ TableName: env.table, Item: { ...keys.sectionGroup(id), ...indexAttrs(next), ...next } }));
  if (next.category !== g.category) {
    // Child sections and every subsection below follow into the new category.
    const below = descendantIds(all, id);
    for (const d of all.filter((x) => below.has(x.groupId) && x.groupId !== id)) {
      const nd = { ...d, category: next.category };
      await ddb.send(new PutCommand({ TableName: env.table, Item: { ...keys.sectionGroup(d.groupId), ...indexAttrs(nd), ...nd } }));
    }
    for (const t of (await listTemplates(true)).filter((x) => x.groupId && below.has(x.groupId))) await setTemplateCategory(t.templateId, next.category);
  }
  return json(200, { group: next });
}

export async function remove(id: string, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  await getGroup(id);
  if ((await listGroups()).some((g) => g.parentId === id)) throw conflict('Move or delete the sections inside it first');
  const used = (await listTemplates(true)).filter((t) => t.groupId === id);
  if (used.length) throw conflict(`Move its ${used.length} subsection(s) first (retired ones too)`);
  await ddb.send(new DeleteCommand({ TableName: env.table, Key: keys.sectionGroup(id) }));
  return json(200, { ok: true });
}

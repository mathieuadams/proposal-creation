import { PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { keys, type BomPlacement, type PageRef, type ProductTemplate, type TemplateMeta } from '@proposal/shared';
import { ddb, env, nowIso } from '../lib/aws';
import { requireRole, type User } from '../lib/auth';
import { badRequest, conflict, json, notFound, parseBody, type Event, type Result } from '../lib/http';
import { clean, getItem, listTemplates } from '../lib/repo';

const ID_RE = /^[A-Z0-9][A-Z0-9-]{1,40}$/;
const PLACEMENTS: BomPlacement[] = ['none', 'top', 'appendix'];

export async function getProduct(id: string): Promise<ProductTemplate> {
  const t = await getItem<ProductTemplate>(keys.productTemplate(id));
  if (!t) throw notFound('Template');
  return t;
}

export async function list(): Promise<Result> {
  const res = await ddb.send(
    new QueryCommand({ TableName: env.table, IndexName: 'GSI2', KeyConditionExpression: 'GSI2PK = :pk', ExpressionAttributeValues: { ':pk': 'PTPL' } }),
  );
  return json(200, { items: (res.Items ?? []).map((i) => clean<ProductTemplate>(i)) });
}

export async function get(id: string): Promise<Result> {
  return json(200, { template: await getProduct(id) });
}

function cleanSections(raw: unknown, library: Map<string, TemplateMeta>): ProductTemplate['sections'] {
  if (!Array.isArray(raw) || raw.length > 300) throw badRequest('sections must be an array (max 300)');
  const seen = new Set<string>();
  return raw.map((s: { templateId?: string; pages?: unknown }) => {
    const id = String(s?.templateId ?? '');
    if (!library.has(id)) throw badRequest(`Unknown section ${id}`);
    if (seen.has(id)) throw badRequest(`Section ${id} is listed twice`);
    seen.add(id);
    if (s.pages === undefined || s.pages === null) return { templateId: id };
    if (!Array.isArray(s.pages) || s.pages.some((p) => !Number.isInteger(p) || Number(p) < 1)) throw badRequest(`Section ${id}: pages must be page numbers`);
    return { templateId: id, pages: (s.pages as number[]).slice(0, 2000) };
  });
}

async function save(t: ProductTemplate, expectedUpdatedAt?: string): Promise<void> {
  await ddb
    .send(
      new PutCommand({
        TableName: env.table,
        Item: { ...keys.productTemplate(t.productTemplateId), GSI2PK: 'PTPL', GSI2SK: t.name.toLowerCase(), ...t },
        ...(expectedUpdatedAt
          ? { ConditionExpression: 'updatedAt = :u', ExpressionAttributeValues: { ':u': expectedUpdatedAt } }
          : { ConditionExpression: 'attribute_not_exists(PK)' }),
      }),
    )
    .catch((e: { name?: string }) => {
      if (e.name === 'ConditionalCheckFailedException') {
        throw conflict(expectedUpdatedAt ? 'This template was changed by someone else; reload and try again' : `Template ${t.productTemplateId} already exists`);
      }
      throw e;
    });
}

function fields(b: Record<string, unknown>, library: Map<string, TemplateMeta>, current?: ProductTemplate) {
  const name = String(b.name ?? current?.name ?? '').trim().slice(0, 120);
  if (!name) throw badRequest('name is required');
  const combinedBom = (b.combinedBom ?? current?.combinedBom ?? 'appendix') as BomPlacement;
  if (!PLACEMENTS.includes(combinedBom)) throw badRequest('combinedBom must be none, top or appendix');
  return {
    name,
    description: String(b.description ?? current?.description ?? '').slice(0, 1000),
    sections: b.sections !== undefined ? cleanSections(b.sections, library) : current?.sections ?? [],
    ruleSetId: String(b.ruleSetId ?? current?.ruleSetId ?? '') || undefined,
    combinedBom,
  };
}

export async function create(event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const b = parseBody<Record<string, unknown>>(event);
  const id = String(b.productTemplateId ?? '').toUpperCase();
  if (!ID_RE.test(id)) throw badRequest('id must be uppercase letters, digits and dashes (e.g. TIER-2)');
  const library = new Map((await listTemplates()).map((t) => [t.templateId, t]));
  let base: ProductTemplate | undefined;
  if (b.copyFrom) base = await getProduct(String(b.copyFrom));
  const t: ProductTemplate = { productTemplateId: id, ...fields({ ...base, ...b }, library), updatedAt: nowIso(), updatedBy: user.name };
  await save(t);
  return json(201, { template: t });
}

export async function update(id: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const current = await getProduct(id);
  const b = parseBody<Record<string, unknown>>(event);
  const library = new Map((await listTemplates(true)).map((t) => [t.templateId, t]));
  const t: ProductTemplate = { ...current, ...fields(b, library, current), updatedAt: nowIso(), updatedBy: user.name };
  await save(t, String(b.expectedUpdatedAt ?? current.updatedAt));
  return json(200, { template: t });
}

/** Starting page layout for a proposal made from a product template (latest section versions). */
export async function productPages(t: ProductTemplate): Promise<PageRef[]> {
  const library = new Map((await listTemplates()).map((x) => [x.templateId, x]));
  const out: PageRef[] = [];
  for (const s of t.sections) {
    const meta = library.get(s.templateId);
    if (!meta) continue; // retired since the template was saved
    const n = meta.pageCount ?? 0;
    const pages = s.pages ?? Array.from({ length: n }, (_, i) => i + 1);
    for (const p of pages) if (p <= n) out.push({ src: s.templateId, v: meta.latestVersion, p, r: `template ${t.productTemplateId}` });
  }
  return out;
}

import { getGroup, listCategories } from './library';
import { createHash, randomUUID } from 'node:crypto';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  countPages,
  mergePages,
  keys,
  s3Keys,
  TEMPLATE_ID_RE,
  type RuleSet,
  type TemplateKind,
  type TemplateMeta,
  type TemplateVersion,
  type DocType,
  cleanBomLines,
  libraryCategory,
} from '@proposal/shared';
import { ddb, env, getObjectBytes, nowIso, presignGet, presignPut, s3 } from '../lib/aws';
import { requireRole, type User } from '../lib/auth';
import { badRequest, conflict, json, notFound, parseBody, type Event, type Result } from '../lib/http';
import { clean, getActiveRules, getItem, getTemplateVersion, listTemplates, templateIndexAttrs } from '../lib/repo';
import { addRule, fieldKeys, normaliseRules } from './proposalTemplates';
import type { Condition, SelectionRule } from '@proposal/shared';

const MAX_TEMPLATE_BYTES = 100 * 1024 * 1024;
const KINDS: TemplateKind[] = ['section', 'component'];

export async function list(event: Event, user: User): Promise<Result> {
  const includeRetired = event.queryStringParameters?.includeRetired === 'true' && user.role === 'Admin';
  return json(200, { items: await listTemplates(includeRetired) });
}

export async function detail(id: string): Promise<Result> {
  const meta = await getItem<TemplateMeta>(keys.template(id));
  if (!meta) throw notFound('Template');
  const res = await ddb.send(
    new QueryCommand({
      TableName: env.table,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :v)',
      ExpressionAttributeValues: { ':pk': `TPL#${id}`, ':v': 'VER#' },
      ScanIndexForward: false,
    }),
  );
  return json(200, { template: meta, versions: (res.Items ?? []).map((i) => clean<TemplateVersion>(i)) });
}

export async function versionUrl(id: string, v: number): Promise<Result> {
  const tv = await getTemplateVersion(id, v);
  return json(200, { url: await presignGet(tv.s3Key), pageCount: tv.pageCount, sha256: tv.sha256 });
}

export async function uploadUrl(user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const uploadKey = s3Keys.upload(user.id, randomUUID());
  return json(200, { uploadKey, url: await presignPut(uploadKey) });
}

/**
 * Register an uploaded PDF as a new template, or as a new version of an existing one.
 * The PDF is validated, page-counted and hashed, then copied to its permanent key.
 */
export async function register(event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const b = parseBody<{
    templateId?: string;
    title?: string;
    category?: string;
    groupId?: string | null;
    kind?: TemplateKind;
    owningTeam?: string;
    docType?: DocType;
    bomMultiplierFields?: string[];
    bomUnitName?: string;
    defaultOrder?: number;
    uploadKey?: string;
    /**
     * Page editor: build the new version page by page from earlier versions of this template
     * ({ from: "template", v, p }) and uploaded PDFs ({ from: "upload", uploadKey, p }). Replaces uploadKey.
     */
    pages?: { from: 'template' | 'upload'; v?: number; uploadKey?: string; p: number }[];
    /** "new" fails if the id exists; "update" fails if it does not. Omit to allow either. */
    mode?: 'new' | 'update';
    /** Optional: link the template to the intake form by adding a rule to a proposal template. */
    link?: { templateSetId: string; description?: string; match?: 'all' | 'any' | 'always'; conditions?: Condition[]; pages?: string };
  }>(event);
  const templateId = String(b.templateId ?? '').toUpperCase();
  if (!TEMPLATE_ID_RE.test(templateId)) throw badRequest('templateId must be uppercase letters, digits and dashes (e.g. SDD-08-IGNITION)');
  const composed = Array.isArray(b.pages) && b.pages.length > 0;
  const uploadKeys = new Set<string>();
  if (composed) {
    if (b.pages!.length > 2000) throw badRequest('Too many pages (2000 max)');
    for (const pg of b.pages!) if (pg.from === 'upload') uploadKeys.add(String(pg.uploadKey ?? ''));
  } else if (b.uploadKey) uploadKeys.add(b.uploadKey);
  else throw badRequest('Provide uploadKey (whole PDF) or pages (page editor)');
  for (const k of uploadKeys) if (!k.startsWith(`uploads/${user.id}/`)) throw badRequest('Upload keys must come from /templates/upload-url');

  const existing = await getItem<TemplateMeta>(keys.template(templateId));
  if (b.mode === 'new' && existing) throw conflict(`Template ${templateId} already exists — choose "update existing" to add a version`);
  if (b.mode === 'update' && !existing) throw notFound(`Template ${templateId}`);
  const title = String(b.title ?? existing?.title ?? '').trim().slice(0, 200);
  if (!title) throw badRequest('title is required');
  const kind = (b.kind ?? existing?.kind ?? 'section') as TemplateKind;
  if (!KINDS.includes(kind)) throw badRequest('kind must be section or component');
  const defaultOrder = Number(b.defaultOrder ?? existing?.defaultOrder ?? 1000);
  if (!Number.isInteger(defaultOrder) || defaultOrder < 0 || defaultOrder > 999999) throw badRequest('defaultOrder must be an integer 0–999999');

  // Validate the intake link before storing anything, so a bad rule does not leave a half-done upload.
  let rule: Partial<SelectionRule> | undefined;
  if (b.link?.templateSetId) {
    const include = b.link.pages?.trim() ? `${templateId}:${b.link.pages.trim()}` : templateId;
    rule = {
      id: `R-${templateId}`.slice(0, 60),
      description: b.link.description || `Include ${title}`,
      match: b.link.match ?? 'all',
      conditions: b.link.conditions ?? [],
      include: [include],
    };
    normaliseRules([rule], await fieldKeys());
  }

  let bytes: Uint8Array;
  if (composed) {
    const sources = new Map<string, Uint8Array>();
    const layout = b.pages!.map((pg) => {
      const p = Number(pg.p);
      if (pg.from === 'template') {
        const v = Number(pg.v);
        if (!existing || !Number.isInteger(v) || v < 1 || v > existing.latestVersion) throw badRequest(`Unknown version ${String(pg.v)} of ${templateId}`);
        return { src: `T`, v, p };
      }
      return { src: `U:${String(pg.uploadKey)}`, v: 0, p };
    });
    try {
      for (const k of new Set(layout.map((x) => `${x.src}@${x.v}`))) {
        const at = k.lastIndexOf('@');
        const src = k.slice(0, at);
        const v = Number(k.slice(at + 1));
        sources.set(k, src === 'T' ? await getObjectBytes((await getTemplateVersion(templateId, v)).s3Key) : await getObjectBytes(src.slice(2)));
      }
      bytes = (await mergePages(sources, layout, { title })).bytes;
    } catch (e) {
      if (e instanceof RangeError) throw badRequest(e.message);
      throw e;
    }
  } else {
    bytes = await getObjectBytes(b.uploadKey!);
  }
  if (bytes.byteLength > MAX_TEMPLATE_BYTES) throw badRequest('Template PDF is larger than 100 MB');
  let pageCount: number;
  try {
    pageCount = await countPages(bytes);
  } catch {
    throw badRequest('Uploaded file is not a readable PDF');
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const version = (existing?.latestVersion ?? 0) + 1;
  const s3Key = s3Keys.template(templateId, version);
  await s3.send(new PutObjectCommand({ Bucket: env.bucket, Key: s3Key, Body: bytes, ContentType: 'application/pdf' }));

  const ts = nowIso();
  const place = await placement(b, existing);
  const meta: TemplateMeta = {
    templateId,
    title,
    kind,
    ...place,
    owningTeam: String(b.owningTeam ?? existing?.owningTeam ?? 'Engineering').slice(0, 60),
    docType: b.docType === 'engineering' || b.docType === 'text' ? b.docType : existing?.docType ?? 'text',
    ...multiplierFields(b, existing),
    defaultOrder,
    latestVersion: version,
    status: 'active',
    pageCount,
  };
  // A new version keeps the previous version's bill of materials until someone changes it.
  const prev = existing ? await getItem<TemplateVersion>(keys.templateVersion(templateId, existing.latestVersion)) : undefined;
  const tv: TemplateVersion = {
    templateId,
    version,
    s3Key,
    pageCount,
    sha256,
    uploadedBy: user.name,
    createdAt: ts,
    ...(prev?.bom ? { bom: prev.bom, ...(prev.bomSource ? { bomSource: prev.bomSource } : {}) } : {}),
  };
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: env.table,
              Item: { ...keys.template(templateId), ...templateIndexAttrs(meta), ...meta, updatedAt: ts, updatedBy: user.name },
              ConditionExpression: existing ? 'latestVersion = :prev' : 'attribute_not_exists(PK)',
              ...(existing ? { ExpressionAttributeValues: { ':prev': existing.latestVersion } } : {}),
            },
          },
          { Put: { TableName: env.table, Item: { ...keys.templateVersion(templateId, version), ...tv }, ConditionExpression: 'attribute_not_exists(PK)' } },
        ],
      }),
    );
  } catch (e) {
    if ((e as { name?: string }).name === 'TransactionCanceledException') throw conflict('Someone else published a version of this template at the same time; try again');
    throw e;
  }
  await Promise.all([...uploadKeys].map((Key) => s3.send(new DeleteObjectCommand({ Bucket: env.bucket, Key })).catch(() => undefined)));

  let linkedRule: SelectionRule | undefined;
  if (rule && b.link) {
    const set = await addRule(b.link.templateSetId, rule, user);
    linkedRule = set.ruleSet.rules.find((x) => x.id === rule!.id);
  }
  return json(201, { template: meta, version: tv, linkedRule });
}

export async function update(id: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const b = parseBody<{ status?: string; title?: string; defaultOrder?: number; category?: string; groupId?: string | null; docType?: string; bomMultiplierFields?: string[]; bomUnitName?: string }>(event);
  const meta = await getItem<TemplateMeta>(keys.template(id));
  if (!meta) throw notFound('Template');
  // Unticking every quantity field or clearing the unit name must clear them.
  const kept: TemplateMeta = { ...meta };
  if (b.bomMultiplierFields !== undefined) delete kept.bomMultiplierFields;
  if (b.bomUnitName !== undefined) delete kept.bomUnitName;
  if (b.groupId !== undefined || b.category !== undefined) {
    delete kept.groupId;
    Object.assign(kept, await placement(b, meta));
  }
  const next: TemplateMeta = {
    ...kept,
    ...(b.status === 'active' || b.status === 'retired' ? { status: b.status } : {}),
    ...(typeof b.title === 'string' && b.title.trim() ? { title: b.title.trim().slice(0, 200) } : {}),
    ...(Number.isInteger(b.defaultOrder) ? { defaultOrder: Number(b.defaultOrder) } : {}),
    ...(b.docType === 'text' || b.docType === 'engineering' ? { docType: b.docType } : {}),
    ...multiplierFields(b, meta),
  };
  await ddb.send(
    new PutCommand({
      TableName: env.table,
      Item: { ...keys.template(id), ...templateIndexAttrs(next), ...next, updatedAt: nowIso(), updatedBy: user.name },
    }),
  );
  return json(200, { template: next });
}

export async function getRules(): Promise<Result> {
  return json(200, { ruleSet: await getActiveRules() });
}

/** Publish a new rule set version (Admin). Phase 2 adds the visual editor on top of this. */
export async function publishRules(event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const { ruleSet } = parseBody<{ ruleSet?: RuleSet }>(event);
  if (!ruleSet || !Array.isArray(ruleSet.rules) || ruleSet.rules.length > 500) throw badRequest('ruleSet.rules must be an array');
  const ids = new Set<string>();
  for (const r of ruleSet.rules) {
    if (!r || typeof r.id !== 'string' || !r.id || ids.has(r.id)) throw badRequest('Each rule needs a unique id');
    ids.add(r.id);
    if (!Array.isArray(r.include) || r.include.some((t) => typeof t !== 'string')) throw badRequest(`Rule ${r.id}: include must list template ids`);
    if (r.when === undefined) throw badRequest(`Rule ${r.id}: when is required`);
  }
  const counter = await ddb.send(
    new UpdateCommand({
      TableName: env.table,
      Key: { PK: 'RULES', SK: 'COUNTER' },
      UpdateExpression: 'ADD #n :one',
      ExpressionAttributeNames: { '#n': 'value' },
      ExpressionAttributeValues: { ':one': 1 },
      ReturnValues: 'UPDATED_NEW',
    }),
  );
  const version = Number(counter.Attributes?.value ?? 1) + 1; // v1 is the built-in default set
  const stored: RuleSet = { version, rules: ruleSet.rules };
  const ts = nowIso();
  await ddb.send(
    new TransactWriteCommand({
      TransactItems: [
        { Put: { TableName: env.table, Item: { ...keys.rules(version), ruleSet: stored, publishedBy: user.name, publishedAt: ts } } },
        { Put: { TableName: env.table, Item: { ...keys.rulesActive(), version, publishedBy: user.name, publishedAt: ts } } },
      ],
    }),
  );
  return json(201, { ruleSet: stored });
}

/** Set the bill of materials of a section version (latest by default). Engineering sections only. */
export async function setBom(id: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const meta = await getItem<TemplateMeta>(keys.template(id));
  if (!meta) throw notFound('Template');
  const b = parseBody<{ lines?: unknown; version?: number; source?: { fileName?: string; sheet?: string; rows?: number } }>(event);
  // BOMs come from an imported spreadsheet, never typed in: the source file is required.
  const fileName = String(b.source?.fileName ?? '').trim().slice(0, 200);
  if (!fileName) throw badRequest('Import the BOM from an Excel or CSV file (source.fileName is required)');
  const version = b.version ? Number(b.version) : meta.latestVersion;
  await getTemplateVersion(id, version);
  let lines;
  try {
    lines = cleanBomLines(b.lines);
  } catch (e) {
    throw badRequest((e as Error).message);
  }
  await ddb.send(
    new UpdateCommand({
      TableName: env.table,
      Key: keys.templateVersion(id, version),
      UpdateExpression: 'SET bom = :b, bomSource = :s, bomUpdatedBy = :u, bomUpdatedAt = :t',
      ExpressionAttributeValues: {
        ':b': lines,
        ':s': { fileName, ...(b.source?.sheet ? { sheet: String(b.source.sheet).slice(0, 100) } : {}), rows: lines.length, importedBy: user.name, importedAt: nowIso() },
        ':u': user.name,
        ':t': nowIso(),
      },
    }),
  );
  if (meta.docType !== 'engineering') {
    await ddb.send(
      new UpdateCommand({ TableName: env.table, Key: keys.template(id), UpdateExpression: 'SET docType = :d', ExpressionAttributeValues: { ':d': 'engineering' } }),
    );
  }
  return json(200, { templateId: id, version, lines, source: { fileName, sheet: b.source?.sheet, rows: lines.length, importedBy: user.name } });
}

/** BOM multiplier settings: numeric intake field keys (summed) and the name of one unit. */
function multiplierFields(b: { bomMultiplierFields?: unknown; bomUnitName?: unknown }, existing?: TemplateMeta): Pick<TemplateMeta, 'bomMultiplierFields' | 'bomUnitName'> {
  const fields =
    b.bomMultiplierFields === undefined
      ? existing?.bomMultiplierFields
      : Array.isArray(b.bomMultiplierFields)
        ? b.bomMultiplierFields.map(String).filter((k) => /^[a-zA-Z][a-zA-Z0-9]{1,40}$/.test(k)).slice(0, 10)
        : undefined;
  const unit = b.bomUnitName === undefined ? existing?.bomUnitName : String(b.bomUnitName).trim().slice(0, 40) || undefined;
  return { ...(fields?.length ? { bomMultiplierFields: fields } : {}), ...(unit ? { bomUnitName: unit } : {}) };
}

/** Category and library section of a subsection: the section decides the category. */
async function placement(b: { category?: string; groupId?: string | null }, existing?: TemplateMeta): Promise<Pick<TemplateMeta, 'category' | 'groupId'>> {
  const groupId = b.groupId === undefined ? existing?.groupId : b.groupId || undefined;
  if (groupId) {
    const g = await getGroup(groupId);
    return { category: g.category, groupId };
  }
  return { category: libraryCategory(b.category ?? existing?.category, await listCategories()) };
}

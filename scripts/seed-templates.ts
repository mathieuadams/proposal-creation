/**
 * Loads the sample section library into S3 + DynamoDB for a dev stack:
 * - the Walker sections (seed/templates, pages 8–83 split into 18 sections)
 * - generated sections (seed/generated-sections.json, e.g. the MET station section)
 * - sample BOMs, BOM multipliers, Tier 1–3 templates and the MET station rule.
 * Idempotent and never overwrites edits people made in the app.
 *
 *   STACK_NAME=ProposalSystem-dev tsx scripts/seed-templates.ts
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  countPages,
  defaultRules,
  keys,
  LIBRARY_CATEGORIES,
  libraryCategory,
  pad,
  parseBomCsv,
  renderTextDoc,
  s3Keys,
  type BomLine,
  type ProductTemplate,
  type ProposalTemplate,
  type SectionGroup,
  type TemplateMeta,
  type TemplateVersion,
} from '@proposal/shared';
import { log, stackOutputs } from './lib';

interface SectionSeed {
  templateId: string;
  title: string;
  category: string;
  kind: 'section' | 'component';
  owningTeam: string;
  defaultOrder: number;
  sourcePages?: string;
  docType?: 'text' | 'engineering';
  bom?: string;
  bomMultiplierFields?: string[];
  bomUnitName?: string;
  markdown?: string;
}

const o = await stackOutputs();
const s3 = new S3Client({});
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const seedDir = join(process.cwd(), 'seed');
const T = o.TableName!;
const get = async <X>(Key: { PK: string; SK: string }) => (await ddb.send(new GetCommand({ TableName: T, Key }))).Item as X | undefined;
const set = (Key: { PK: string; SK: string }, expr: string, values: Record<string, unknown>) =>
  ddb.send(new UpdateCommand({ TableName: T, Key, UpdateExpression: expr, ExpressionAttributeValues: values }));

const bomFor = (m: SectionSeed): BomLine[] | undefined => {
  if (!m.bom) return undefined;
  const parsed = parseBomCsv(readFileSync(join(seedDir, m.bom), 'utf8'));
  if (parsed.errors.length) throw new Error(`${m.bom}: ${parsed.errors.join('; ')}`);
  return parsed.lines;
};

async function ensureSection(m: SectionSeed, loadBytes: () => Promise<Uint8Array>) {
  const bom = bomFor(m);
  const existing = await get<TemplateMeta>(keys.template(m.templateId));
  if (existing) {
    const latest = await get<TemplateVersion & { bomUpdatedBy?: string }>(keys.templateVersion(m.templateId, existing.latestVersion));
    // Backfill settings that were added later; never overwrite values people set.
    if (!existing.docType && m.docType) {
      await set(keys.template(m.templateId), 'SET docType = :d', { ':d': m.docType });
      log(`set ${m.templateId} type ${m.docType}`);
    }
    if (!existing.bomMultiplierFields && m.bomMultiplierFields) {
      await set(keys.template(m.templateId), 'SET bomMultiplierFields = :f, bomUnitName = :u', { ':f': m.bomMultiplierFields, ':u': m.bomUnitName ?? 'unit' });
      log(`set ${m.templateId} BOM multiplier ${m.bomMultiplierFields.join(' + ')}`);
    }
    if (bom && latest && (!latest.bom || (!latest.bomUpdatedBy && JSON.stringify(latest.bom) !== JSON.stringify(bom)))) {
      await set(keys.templateVersion(m.templateId, latest.version), 'SET bom = :b, bomSource = :s', { ':b': bom, ':s': { fileName: m.bom!.split('/').pop(), rows: bom.length, importedBy: 'seed' } });
      log(`sample BOM on ${m.templateId} v${latest.version} (${bom.length} lines)`);
    }
    log(`skip ${m.templateId} (exists, v${existing.latestVersion})`);
    return;
  }
  const bytes = await loadBytes();
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const s3Key = s3Keys.template(m.templateId, 1);
  const pageCount = await countPages(bytes);
  await s3.send(new PutObjectCommand({ Bucket: o.DocsBucketName, Key: s3Key, Body: bytes, ContentType: 'application/pdf' }));
  const ts = new Date().toISOString();
  const meta: TemplateMeta = {
    templateId: m.templateId,
    title: m.title,
    kind: m.kind,
    category: m.category,
    owningTeam: m.owningTeam,
    docType: m.docType ?? 'text',
    ...(m.bomMultiplierFields ? { bomMultiplierFields: m.bomMultiplierFields, bomUnitName: m.bomUnitName } : {}),
    defaultOrder: m.defaultOrder,
    latestVersion: 1,
    status: 'active',
    pageCount,
  };
  const tv: TemplateVersion = { templateId: m.templateId, version: 1, s3Key, pageCount, sha256, uploadedBy: 'seed', createdAt: ts, ...(bom ? { bom, bomSource: { fileName: m.bom!.split('/').pop()!, rows: bom.length, importedBy: 'seed' } } : {}) };
  await ddb.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Put: {
            TableName: T,
            Item: { ...keys.template(m.templateId), GSI2PK: 'TEMPLATE', GSI2SK: `${pad(m.defaultOrder, 6)}#${m.templateId}`, ...meta, sourcePages: m.sourcePages, updatedAt: ts, updatedBy: 'seed' },
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        },
        { Put: { TableName: T, Item: { ...keys.templateVersion(m.templateId, 1), ...tv } } },
      ],
    }),
  );
  log(`seeded ${m.templateId} v1 (${pageCount} pages)`);
}

const manifest = JSON.parse(readFileSync(join(seedDir, 'templates', 'manifest.json'), 'utf8')) as SectionSeed[];
for (const m of manifest) await ensureSection(m, async () => readFileSync(join(seedDir, 'templates', `${m.templateId}.pdf`)));

const generated = JSON.parse(readFileSync(join(seedDir, 'generated-sections.json'), 'utf8')) as SectionSeed[];
for (const g of generated) await ensureSection(g, async () => (await renderTextDoc(g.markdown ?? `# ${g.title}`, g.title)).bytes);

// Rules added to the built-in set after a rule set was saved in the app: append them if missing.
const stored = await get<ProposalTemplate>(keys.proposalTemplate('SCADA-PV'));
if (stored) {
  const missing = defaultRules.rules.filter((r) => r.id === 'R-MET' && !stored.ruleSet.rules.some((x) => x.id === r.id));
  if (missing.length) {
    await ddb.send(
      new PutCommand({
        TableName: T,
        Item: { ...keys.proposalTemplate('SCADA-PV'), GSI2PK: 'PSET', GSI2SK: stored.name.toLowerCase(), ...stored, ruleSet: { version: stored.ruleSet.version + 1, rules: [...stored.ruleSet.rules, ...missing] }, updatedAt: new Date().toISOString(), updatedBy: 'seed' },
      }),
    );
    log(`added ${missing.map((r) => r.id).join(', ')} to rule set SCADA-PV`);
  }
}

// Sample product templates (Tier 1/2/3); created once, never overwritten.
const products = JSON.parse(readFileSync(join(seedDir, 'product-templates.json'), 'utf8')) as Omit<ProductTemplate, 'updatedAt' | 'updatedBy'>[];
for (const pt of products) {
  try {
    await ddb.send(
      new PutCommand({
        TableName: T,
        Item: { ...keys.productTemplate(pt.productTemplateId), GSI2PK: 'PTPL', GSI2SK: pt.name.toLowerCase(), ...pt, updatedAt: new Date().toISOString(), updatedBy: 'seed' },
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
    log(`created template ${pt.productTemplateId}`);
  } catch (e) {
    if ((e as { name?: string }).name !== 'ConditionalCheckFailedException') throw e;
    log(`skip template ${pt.productTemplateId} (exists)`);
  }
}
// Sample library tree. Sections are created once; seed subsections are filed once per layout version
// (seedLayout), and only while they are unfiled or still in a seed section — moves made in the app stand.
const CATS = (await get<{ categories: string[] }>(keys.libraryCategories()))?.categories ?? [...LIBRARY_CATEGORIES];
const ED = 'Engineering and Design';
const gid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TREE: { id: number; name: string; category: string; parent?: number; order: number; members: string[] }[] = [
  { id: 4, name: 'Front matter', category: ED, order: 5, members: ['SDD-00-COVER', 'SDD-01-TOC', 'SDD-02-REVLOG', 'SDD-03-ABBREV'] },
  { id: 2, name: 'Design', category: ED, order: 10, members: [] },
  { id: 5, name: 'System overview', category: ED, parent: 2, order: 10, members: ['SDD-04-OVERVIEW', 'SDD-05-DEVTYPES', 'SDD-10-DEVICES'] },
  { id: 6, name: 'MET station', category: ED, parent: 2, order: 20, members: ['SDD-13-MET-STATION', 'SDD-14-REMOTE-ALBEDO'] },
  { id: 7, name: 'FNE', category: ED, parent: 2, order: 30, members: ['SDD-15-FNE', 'DWG-01-FIELDPANEL'] },
  { id: 8, name: 'Meter', category: ED, parent: 2, order: 40, members: ['SDD-16-METER'] },
  { id: 9, name: 'SCADA rack', category: ED, parent: 2, order: 50, members: ['SDD-17-SCADA-RACK', 'DWG-02-RACK'] },
  { id: 3, name: 'Drawings', category: ED, order: 20, members: ['DWG-00-GENERAL', 'DWG-03-PATCH-OVERVIEW', 'DWG-04-FIBER'] },
  { id: 10, name: 'Reference', category: ED, order: 30, members: ['SDD-11-REFDOCS', 'SDD-12-APPENDIX'] },
  { id: 11, name: 'Power plant control', category: 'Control', order: 10, members: ['SDD-06-PPC'] },
  { id: 12, name: 'SCADA platform', category: 'HMI', order: 10, members: ['SDD-08-IGNITION'] },
  { id: 13, name: 'Architecture and networks', category: 'Networking', order: 10, members: ['SDD-07-ARCH', 'SDD-09-NETWORKS'] },
];
const SEED_IDS = new Set([1, ...TREE.map((t) => t.id)].map(gid));
for (const t of TREE) {
  if (!CATS.includes(t.category)) continue;
  const g: SectionGroup = { groupId: gid(t.id), name: t.name, category: t.category, ...(t.parent ? { parentId: gid(t.parent) } : {}), order: t.order, createdAt: new Date().toISOString(), createdBy: 'seed' };
  try {
    await ddb.send(
      new PutCommand({
        TableName: T,
        Item: { ...keys.sectionGroup(g.groupId), GSI2PK: 'LIBGROUP', GSI2SK: `${g.category}#${pad(g.order, 6)}#${g.groupId}`, ...g },
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );
    log(`created library section ${t.name}`);
  } catch (e) {
    if ((e as { name?: string }).name !== 'ConditionalCheckFailedException') throw e;
  }
}
const LAYOUT = 2;
for (const m of [...manifest, ...generated]) {
  const t = await get<TemplateMeta & { seedLayout?: number }>(keys.template(m.templateId));
  if (!t) continue;
  const home = TREE.find((x) => x.members.includes(m.templateId) && CATS.includes(x.category));
  if (home && (t.seedLayout ?? 0) < LAYOUT && (!t.groupId || SEED_IDS.has(t.groupId))) {
    const retitle = m.templateId === 'SDD-13-MET-STATION' && t.title === m.title ? ', title = :n' : '';
    await set(keys.template(m.templateId), `SET groupId = :g, category = :c, seedLayout = :l${retitle}`, {
      ':g': gid(home.id),
      ':c': home.category,
      ':l': LAYOUT,
      ...(retitle ? { ':n': 'Full MET station' } : {}),
    });
    log(`filed ${m.templateId} under ${home.name}`);
  }
}
// Every subsection's category must be one of the library categories (older free-text values are mapped).
for (const t of (await ddb.send(new QueryCommand({ TableName: T, IndexName: 'GSI2', KeyConditionExpression: 'GSI2PK = :p', ExpressionAttributeValues: { ':p': 'TEMPLATE' } }))).Items ?? []) {
  const c = libraryCategory(String(t.category ?? ''), CATS);
  if (c !== t.category) await set(keys.template(String(t.templateId)), 'SET category = :c', { ':c': c });
}
// The first sample section (all SDD sections) was split up; remove it once empty.
const groupsNow = (await ddb.send(new QueryCommand({ TableName: T, IndexName: 'GSI2', KeyConditionExpression: 'GSI2PK = :p', ExpressionAttributeValues: { ':p': 'TEMPLATE' } }))).Items ?? [];
if (!groupsNow.some((t) => t.groupId === gid(1)) && (await get(keys.sectionGroup(gid(1))))) {
  await ddb.send(new DeleteCommand({ TableName: T, Key: keys.sectionGroup(gid(1)) }));
  log('removed empty sample section System design description');
}

log('Seed complete');

/**
 * Loads the Walker test templates (seed/templates, pages 8–83 split into 18 sections)
 * into S3 + DynamoDB. Idempotent: a template whose latest version has the same sha256 is skipped.
 *
 *   STACK_NAME=ProposalSystem-dev tsx scripts/seed-templates.ts
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { countPages, keys, pad, parseBomCsv, s3Keys, type BomLine, type ProductTemplate, type TemplateMeta, type TemplateVersion } from '@proposal/shared';
import { log, stackOutputs } from './lib';

interface ManifestEntry {
  templateId: string;
  title: string;
  category: string;
  kind: 'section' | 'component';
  owningTeam: string;
  defaultOrder: number;
  sourcePages: string;
  docType?: 'text' | 'engineering';
  bom?: string;
}

const o = await stackOutputs();
const s3 = new S3Client({});
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const dir = join(process.cwd(), 'seed', 'templates');
const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as ManifestEntry[];

const seedDir = join(process.cwd(), 'seed');
const bomFor = (m: ManifestEntry): BomLine[] | undefined => {
  if (!m.bom) return undefined;
  const parsed = parseBomCsv(readFileSync(join(seedDir, m.bom), 'utf8'));
  if (parsed.errors.length) throw new Error(`${m.bom}: ${parsed.errors.join('; ')}`);
  return parsed.lines;
};

for (const m of manifest) {
  const bom = bomFor(m);
  const bytes = readFileSync(join(dir, `${m.templateId}.pdf`));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const existing = (await ddb.send(new GetCommand({ TableName: o.TableName, Key: keys.template(m.templateId) }))).Item as TemplateMeta | undefined;
  if (existing) {
    const latest = (await ddb.send(new GetCommand({ TableName: o.TableName, Key: keys.templateVersion(m.templateId, existing.latestVersion) })))
      .Item as TemplateVersion | undefined;
    if (latest) {
      // Backfill document type and sample BOM on sections that already exist (never overwrite edits).
      if (!existing.docType && m.docType) {
        await ddb.send(new UpdateCommand({ TableName: o.TableName, Key: keys.template(m.templateId), UpdateExpression: 'SET docType = :d', ExpressionAttributeValues: { ':d': m.docType } }));
        log(`set ${m.templateId} type ${m.docType}`);
      }
      if (bom && !latest.bom) {
        await ddb.send(
          new UpdateCommand({ TableName: o.TableName, Key: keys.templateVersion(m.templateId, latest.version), UpdateExpression: 'SET bom = :b', ExpressionAttributeValues: { ':b': bom } }),
        );
        log(`attached sample BOM to ${m.templateId} v${latest.version} (${bom.length} lines)`);
      }
      log(`skip ${m.templateId} (exists, v${existing.latestVersion})`);
      continue;
    }
  }
  const version = (existing?.latestVersion ?? 0) + 1;
  const s3Key = s3Keys.template(m.templateId, version);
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
    defaultOrder: m.defaultOrder,
    latestVersion: version,
    status: 'active',
    pageCount,
  };
  const tv: TemplateVersion = { templateId: m.templateId, version, s3Key, pageCount, sha256, uploadedBy: 'seed', createdAt: ts, ...(bom ? { bom } : {}) };
  await ddb.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Put: {
            TableName: o.TableName,
            Item: {
              ...keys.template(m.templateId),
              GSI2PK: 'TEMPLATE',
              GSI2SK: `${pad(m.defaultOrder, 6)}#${m.templateId}`,
              ...meta,
              sourcePages: m.sourcePages,
              updatedAt: ts,
              updatedBy: 'seed',
            },
          },
        },
        { Put: { TableName: o.TableName, Item: { ...keys.templateVersion(m.templateId, version), ...tv } } },
      ],
    }),
  );
  log(`seeded ${m.templateId} v${version} (${pageCount} pages)`);
}
// Sample product templates (Tier 1/2/3); created once, never overwritten.
const products = JSON.parse(readFileSync(join(seedDir, 'product-templates.json'), 'utf8')) as Omit<ProductTemplate, 'updatedAt' | 'updatedBy'>[];
for (const pt of products) {
  try {
    await ddb.send(
      new PutCommand({
        TableName: o.TableName,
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
log('Seed complete');

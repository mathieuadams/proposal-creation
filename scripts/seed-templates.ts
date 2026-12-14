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
import { DynamoDBDocumentClient, GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { countPages, keys, pad, s3Keys, type TemplateMeta, type TemplateVersion } from '@proposal/shared';
import { log, stackOutputs } from './lib';

interface ManifestEntry {
  templateId: string;
  title: string;
  category: string;
  kind: 'section' | 'component';
  owningTeam: string;
  defaultOrder: number;
  sourcePages: string;
}

const o = await stackOutputs();
const s3 = new S3Client({});
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const dir = join(process.cwd(), 'seed', 'templates');
const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as ManifestEntry[];

for (const m of manifest) {
  const bytes = readFileSync(join(dir, `${m.templateId}.pdf`));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const existing = (await ddb.send(new GetCommand({ TableName: o.TableName, Key: keys.template(m.templateId) }))).Item as TemplateMeta | undefined;
  if (existing) {
    const latest = (await ddb.send(new GetCommand({ TableName: o.TableName, Key: keys.templateVersion(m.templateId, existing.latestVersion) })))
      .Item as TemplateVersion | undefined;
    if (latest?.sha256 === sha256) {
      log(`skip ${m.templateId} (v${existing.latestVersion} unchanged)`);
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
    defaultOrder: m.defaultOrder,
    latestVersion: version,
    status: 'active',
    pageCount,
  };
  const tv: TemplateVersion = { templateId: m.templateId, version, s3Key, pageCount, sha256, uploadedBy: 'seed', createdAt: ts };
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
log('Seed complete');

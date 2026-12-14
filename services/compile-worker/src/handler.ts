import type { SQSBatchResponse, SQSEvent } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  keys,
  makeCoverPage,
  mergeSections,
  s3Keys,
  type Proposal,
  type ProposalVersion,
  type TemplateVersion,
} from '@proposal/shared';

const table = process.env.TABLE_NAME ?? '';
const bucket = process.env.DOCS_BUCKET ?? '';
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const s3 = new S3Client({});

interface Message {
  jobId: string;
  proposalId: string;
  version: number;
}

async function get<T>(key: { PK: string; SK: string }): Promise<T | undefined> {
  const r = await ddb.send(new GetCommand({ TableName: table, Key: key }));
  return r.Item as T | undefined;
}

async function bytes(key: string): Promise<Uint8Array> {
  const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!r.Body) throw new Error(`Empty object ${key}`);
  return r.Body.transformToByteArray();
}

async function setJob(jobId: string, fields: Record<string, unknown>): Promise<void> {
  const names: Record<string, string> = { '#u': 'updatedAt' };
  const values: Record<string, unknown> = { ':u': new Date().toISOString() };
  const sets = ['#u = :u'];
  Object.entries(fields).forEach(([k, v], i) => {
    names[`#f${i}`] = k;
    values[`:f${i}`] = v;
    sets.push(`#f${i} = :f${i}`);
  });
  await ddb.send(
    new UpdateCommand({
      TableName: table,
      Key: keys.job(jobId),
      UpdateExpression: `SET ${sets.join(', ')}`,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    }),
  );
}

/** Compile one frozen proposal version. Idempotent per (proposalId, version). */
export async function compileVersion(msg: Message): Promise<void> {
  const ver = await get<ProposalVersion>(keys.version(msg.proposalId, msg.version));
  if (!ver) throw new Error(`Version ${msg.proposalId} v${msg.version} not found`);
  const outputKey = s3Keys.compiled(msg.proposalId, msg.version);
  if (ver.compiledKey) {
    await setJob(msg.jobId, { status: 'done', outputKey: ver.compiledKey });
    return;
  }
  await setJob(msg.jobId, { status: 'running' });
  const started = Date.now();

  const ordered = [...ver.sections].sort((a, b) => a.order - b.order);
  const inputs = await Promise.all(
    ordered.map(async (s) => {
      const tv = await get<TemplateVersion>(keys.templateVersion(s.templateId, s.templateVersion));
      if (!tv) throw new Error(`Template ${s.templateId} v${s.templateVersion} not found`);
      return { templateId: s.templateId, bytes: await bytes(tv.s3Key) };
    }),
  );
  let cover: Uint8Array | undefined;
  if (ver.includeGeneratedCover) {
    const p = await get<Proposal>(keys.proposal(msg.proposalId));
    cover = await makeCoverPage(ver.intakeSnapshot, {
      number: p?.number ?? '',
      version: msg.version,
      date: new Date().toISOString().slice(0, 10),
      companyName: process.env.COMPANY_NAME || undefined,
    });
  }
  const out = await mergeSections(inputs, { cover, title: String(ver.intakeSnapshot.projectName ?? 'Proposal') });

  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: outputKey, Body: out.bytes, ContentType: 'application/pdf' }));
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: s3Keys.intakeSnapshot(msg.proposalId, msg.version),
      Body: JSON.stringify(ver.intakeSnapshot, null, 2),
      ContentType: 'application/json',
    }),
  );
  await ddb.send(
    new UpdateCommand({
      TableName: table,
      Key: keys.version(msg.proposalId, msg.version),
      UpdateExpression: 'SET compiledKey = :k, pageCount = :n, sectionPages = :sp, compiledAt = :t',
      ConditionExpression: 'attribute_exists(PK)',
      ExpressionAttributeValues: { ':k': outputKey, ':n': out.pageCount, ':sp': out.sectionPages, ':t': new Date().toISOString() },
    }),
  );
  await setJob(msg.jobId, { status: 'done', outputKey, pageCount: out.pageCount });
  console.log(JSON.stringify({ level: 'info', msg: 'compiled', ...msg, pages: out.pageCount, bytes: out.bytes.byteLength, ms: Date.now() - started }));
}

export async function handler(event: SQSEvent): Promise<SQSBatchResponse> {
  const failures: { itemIdentifier: string }[] = [];
  for (const record of event.Records) {
    let msg: Message | undefined;
    try {
      msg = JSON.parse(record.body) as Message;
      await compileVersion(msg);
    } catch (e) {
      console.error(JSON.stringify({ level: 'error', messageId: record.messageId, msg, error: (e as Error)?.stack ?? String(e) }));
      const attempts = Number(record.attributes?.ApproximateReceiveCount ?? 1);
      if (msg?.jobId) {
        await setJob(msg.jobId, { status: attempts >= 3 ? 'failed' : 'queued', error: (e as Error)?.message ?? String(e) }).catch(() => undefined);
      }
      failures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures: failures };
}

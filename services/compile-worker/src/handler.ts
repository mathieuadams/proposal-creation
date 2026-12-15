import type { SQSBatchResponse, SQSEvent } from 'aws-lambda';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  APPENDIX_PREFIX,
  aggregateBom,
  bomMarkdown,
  bomUnits,
  type TemplateMeta,
  renderTextDoc,
  type BomLine,
  expandToPages,
  groupBlocks,
  keys,
  makeFrontMatter,
  mergePages,
  s3Keys,
  type PageRef,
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

  // Page layouts (current); older versions stored whole sections, which expand the same way.
  let pages: PageRef[] = ver.pages ?? [];
  if (!pages.length && ver.sections?.length) {
    const counts = new Map<string, number>();
    for (const s of ver.sections) {
      const tv = await get<TemplateVersion>(keys.templateVersion(s.templateId, s.templateVersion));
      counts.set(`${s.templateId}@${s.templateVersion}`, tv?.pageCount ?? 0);
    }
    pages = expandToPages([...ver.sections].sort((a, b) => a.order - b.order), (id, v) => counts.get(`${id}@${v}`) ?? 0);
  }
  const sources = new Map<string, Uint8Array>();
  const boms = new Map<string, BomLine[]>();
  await Promise.all(
    [...new Set(pages.map((x) => `${x.src}@${x.v}`))].map(async (k) => {
      const at = k.lastIndexOf('@');
      const src = k.slice(0, at);
      const v = Number(k.slice(at + 1));
      let key: string;
      if (src.startsWith(APPENDIX_PREFIX)) key = s3Keys.appendix(msg.proposalId, src.slice(APPENDIX_PREFIX.length), v);
      else {
        const tv = await get<TemplateVersion>(keys.templateVersion(src, v));
        if (!tv) throw new Error(`Template ${src} v${v} not found`);
        key = tv.s3Key;
        if (tv.bom?.length) boms.set(src, tv.bom);
      }
      sources.set(k, await bytes(key));
    }),
  );
  // Combined bill of materials across engineering sections, in layout order.
  const placement = ver.combinedBom ?? 'none';
  const BOM_SRC = 'COMBINED-BOM';
  let layout = pages;
  if (placement !== 'none' && boms.size) {
    const order = [...new Set(pages.map((x) => x.src))].filter((src) => boms.has(src));
    const bomSections = await Promise.all(
      order.map(async (src) => {
        const meta = await get<TemplateMeta>(keys.template(src));
        return { src, title: meta?.title, unitName: meta?.bomUnitName, lines: boms.get(src)!, units: bomUnits(meta, ver.intakeSnapshot) };
      }),
    );
    const md = bomMarkdown(aggregateBom(bomSections), 'Combined bill of materials', bomSections);
    const doc = await renderTextDoc(md, 'Combined bill of materials');
    sources.set(`${BOM_SRC}@1`, doc.bytes);
    const bomPages = Array.from({ length: doc.pageCount }, (_, i) => ({ src: BOM_SRC, v: 1, p: i + 1 }));
    layout = placement === 'top' ? [...bomPages, ...pages] : [...pages, ...bomPages];
  }
  // Generated cover and table of contents (page numbers count the front matter itself).
  const p = await get<Proposal>(keys.proposal(msg.proposalId));
  const titles = new Map<string, string>([[BOM_SRC, 'Combined bill of materials']]);
  for (const src of new Set(layout.map((x) => x.src))) {
    if (titles.has(src)) continue;
    if (src.startsWith(APPENDIX_PREFIX)) {
      const d = await get<{ title?: string }>(keys.appendix(msg.proposalId, src.slice(APPENDIX_PREFIX.length)));
      titles.set(src, `Appendix - ${d?.title ?? 'document'}`);
    } else titles.set(src, (await get<TemplateMeta>(keys.template(src)))?.title ?? src);
  }
  const front = await makeFrontMatter(layout, (src) => titles.get(src) ?? src, {
    ...(ver.includeGeneratedCover
      ? {
          cover: {
            intake: ver.intakeSnapshot,
            meta: {
              number: p?.number ?? '',
              version: msg.version,
              date: new Date().toISOString().slice(0, 10),
              companyName: process.env.COMPANY_NAME || undefined,
              customer: p?.clientName,
              projectName: p?.projectName || String(ver.intakeSnapshot.projectName ?? ''),
              projectNumber: p?.projectNumber,
            },
          },
        }
      : {}),
    toc: Boolean(ver.includeToc),
  });
  const cover = front.bytes;
  const out = await mergePages(sources, layout, { cover, title: String(ver.intakeSnapshot.projectName ?? 'Proposal') });
  const offset = front.pageCount;
  const sectionPages = [
    ...(cover ? [{ templateId: 'GENERATED-FRONT', from: 1, to: offset }] : []),
    ...groupBlocks(layout, offset).map((b) => ({ templateId: b.src, from: b.from, to: b.to })),
  ];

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
      ExpressionAttributeValues: { ':k': outputKey, ':n': out.pageCount, ':sp': sectionPages, ':t': new Date().toISOString() },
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

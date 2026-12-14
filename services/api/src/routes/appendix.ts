import { randomUUID } from 'node:crypto';
import { DeleteObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { countPages, keys, renderTextDoc, s3Keys, type AppendixDoc } from '@proposal/shared';
import { ddb, env, getObjectBytes, nowIso, presignGet, presignPut, s3 } from '../lib/aws';
import { requireRole, type User } from '../lib/auth';
import { badRequest, conflict, json, notFound, parseBody, type Event, type Result } from '../lib/http';
import { audit, clean, getItem, getProposal } from '../lib/repo';

type StoredDoc = AppendixDoc & { versions: Record<string, number> };

const MAX_TEXT = 200_000;
const MAX_UPLOAD = 100 * 1024 * 1024;

export async function list(proposalId: string): Promise<Result> {
  await getProposal(proposalId);
  const res = await ddb.send(
    new QueryCommand({
      TableName: env.table,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :a)',
      ExpressionAttributeValues: { ':pk': `PROP#${proposalId}`, ':a': 'APPX#' },
    }),
  );
  return json(200, { items: (res.Items ?? []).map((i) => clean<StoredDoc>(i)) });
}

export async function uploadUrl(proposalId: string, user: User): Promise<Result> {
  requireRole(user, 'Editor');
  await getProposal(proposalId);
  const uploadKey = s3Keys.upload(user.id, randomUUID());
  return json(200, { uploadKey, url: await presignPut(uploadKey) });
}

/** Build the PDF for a new version of a doc from either uploaded bytes or text. */
async function buildVersion(
  proposalId: string,
  docId: string,
  version: number,
  b: { kind: 'upload' | 'text'; uploadKey?: string; text?: string; title: string },
  user: User,
): Promise<{ s3Key: string; pageCount: number }> {
  let bytes: Uint8Array;
  let pageCount: number;
  if (b.kind === 'text') {
    if (typeof b.text !== 'string' || !b.text.trim()) throw badRequest('text is required');
    if (b.text.length > MAX_TEXT) throw badRequest('Text is too long (200,000 characters max)');
    ({ bytes, pageCount } = await renderTextDoc(b.text, b.title));
  } else {
    if (!b.uploadKey || !b.uploadKey.startsWith(`uploads/${user.id}/`)) throw badRequest('uploadKey from the upload-url call is required');
    bytes = await getObjectBytes(b.uploadKey);
    if (bytes.byteLength > MAX_UPLOAD) throw badRequest('PDF is larger than 100 MB');
    try {
      pageCount = await countPages(bytes);
    } catch {
      throw badRequest('Uploaded file is not a readable PDF');
    }
  }
  const s3Key = s3Keys.appendix(proposalId, docId, version);
  await s3.send(new PutObjectCommand({ Bucket: env.bucket, Key: s3Key, Body: bytes, ContentType: 'application/pdf' }));
  if (b.kind === 'upload' && b.uploadKey) await s3.send(new DeleteObjectCommand({ Bucket: env.bucket, Key: b.uploadKey }));
  return { s3Key, pageCount };
}

export async function create(proposalId: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Editor');
  await getProposal(proposalId);
  const b = parseBody<{ kind?: string; title?: string; text?: string; uploadKey?: string }>(event);
  const kind = b.kind === 'text' ? 'text' : b.kind === 'upload' ? 'upload' : null;
  if (!kind) throw badRequest('kind must be upload or text');
  const title = String(b.title ?? '').trim().slice(0, 200);
  if (!title) throw badRequest('title is required');
  const docId = randomUUID().slice(0, 8);
  const built = await buildVersion(proposalId, docId, 1, { kind, title, text: b.text, uploadKey: b.uploadKey }, user);
  const doc: StoredDoc = {
    docId,
    title,
    kind,
    version: 1,
    s3Key: built.s3Key,
    pageCount: built.pageCount,
    ...(kind === 'text' ? { text: b.text } : {}),
    versions: { '1': built.pageCount },
    updatedAt: nowIso(),
    updatedBy: user.name,
  };
  await ddb.send(new PutCommand({ TableName: env.table, Item: { ...keys.appendix(proposalId, docId), ...doc }, ConditionExpression: 'attribute_not_exists(PK)' }));
  await audit(proposalId, user, 'appendix-add', { docId, title, kind });
  return json(201, { doc });
}

/** New version of an appendix doc (edited text or a replacement PDF). Older proposal versions keep theirs. */
export async function update(proposalId: string, docId: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Editor');
  const current = await getItem<StoredDoc>(keys.appendix(proposalId, docId));
  if (!current) throw notFound('Appendix document');
  const b = parseBody<{ title?: string; text?: string; uploadKey?: string; expectedVersion?: number }>(event);
  if (b.expectedVersion !== undefined && Number(b.expectedVersion) !== current.version) {
    throw conflict(`${current.title} was changed by ${current.updatedBy} at ${current.updatedAt}. Reload first.`);
  }
  const title = String(b.title ?? current.title).trim().slice(0, 200) || current.title;
  const contentChanged = current.kind === 'text' ? b.text !== undefined && b.text !== current.text : Boolean(b.uploadKey);
  let next: StoredDoc = { ...current, title, updatedAt: nowIso(), updatedBy: user.name };
  if (contentChanged) {
    const version = current.version + 1;
    const built = await buildVersion(proposalId, docId, version, { kind: current.kind, title, text: b.text, uploadKey: b.uploadKey }, user);
    next = {
      ...next,
      version,
      s3Key: built.s3Key,
      pageCount: built.pageCount,
      ...(current.kind === 'text' ? { text: b.text } : {}),
      versions: { ...current.versions, [String(version)]: built.pageCount },
    };
  }
  await ddb.send(
    new PutCommand({
      TableName: env.table,
      Item: { ...keys.appendix(proposalId, docId), ...next },
      ConditionExpression: 'version = :v',
      ExpressionAttributeValues: { ':v': current.version },
    }),
  ).catch((e: { name?: string }) => {
    if (e.name === 'ConditionalCheckFailedException') throw conflict('Someone else updated this document at the same time; reload and try again');
    throw e;
  });
  await audit(proposalId, user, 'appendix-update', { docId, title, version: next.version });
  return json(200, { doc: next });
}

export async function versionUrl(proposalId: string, docId: string, v: number): Promise<Result> {
  const doc = await getItem<StoredDoc>(keys.appendix(proposalId, docId));
  if (!doc || !doc.versions?.[String(v)]) throw notFound('Appendix document version');
  return json(200, { url: await presignGet(s3Keys.appendix(proposalId, docId, v)), pageCount: doc.versions[String(v)] });
}

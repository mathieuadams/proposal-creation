import { randomUUID } from 'node:crypto';
import { PutCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import {
  DEFAULT_TEMPLATE_SET,
  applyRuleLayout,
  expandToPages,
  extractPages,
  keys,
  layoutDiff,
  normaliseIntake,
  pad,
  s3Keys,
  selectSections,
  validateIntake,
  type CompileJob,
  type IntakeAnswers,
  type PageRef,
  type Proposal,
  type ProposalStatus,
  type ProposalVersion,
  type SectionRef,
} from '@proposal/shared';
import { ddb, env, getObjectBytes, nowIso, presignGet, s3, sqs } from '../lib/aws';
import { resolveProject } from './clients';
import { getProduct, productPages } from './products';
import { requireRole, type User } from '../lib/auth';
import { badRequest, conflict, ifMatch, json, notFound, parseBody, type Event, type Result } from '../lib/http';
import {
  audit,
  clean,
  getItem,
  getProposalTemplate,
  getSchema,
  getProposal,
  getVersion,
  listTemplates,
  proposalIndexAttrs,
  sourcePageCounts,
} from '../lib/repo';

const MAX_PAGES = 2000;

const STATUSES: ProposalStatus[] = ['Draft', 'In review', 'Issued', 'Archived'];
const PRESENCE_TTL_S = 60;

function isConditionFailure(e: unknown): boolean {
  const name = (e as { name?: string })?.name;
  return name === 'ConditionalCheckFailedException' || name === 'TransactionCanceledException';
}

async function staleConflict(id: string): Promise<never> {
  const current = await getProposal(id);
  throw conflict(`Changed by ${current.updatedBy} at ${current.updatedAt}. Reload to see their changes.`, {
    lockVersion: current.lockVersion,
    updatedBy: current.updatedBy,
    updatedAt: current.updatedAt,
  });
}

async function nextNumber(): Promise<string> {
  const year = new Date().getUTCFullYear();
  const res = await ddb.send(
    new UpdateCommand({
      TableName: env.table,
      Key: keys.counter(year),
      UpdateExpression: 'ADD #n :one',
      ExpressionAttributeNames: { '#n': 'value' },
      ExpressionAttributeValues: { ':one': 1 },
      ReturnValues: 'UPDATED_NEW',
    }),
  );
  return `P-${year}-${pad(Number(res.Attributes?.value ?? 1))}`;
}

async function checkIntake(raw: unknown): Promise<IntakeAnswers> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw badRequest('answers must be an object');
  const schema = await getSchema();
  const errors = validateIntake(raw as IntakeAnswers, { schema });
  if (errors.length) throw badRequest('Intake has invalid values', errors);
  return normaliseIntake(raw as IntakeAnswers, schema);
}

export async function createProposal(event: Event, user: User): Promise<Result> {
  requireRole(user, 'Editor');
  const body = parseBody<{ answers?: IntakeAnswers; name?: string; templateSetId?: string; clientId?: string; projectId?: string; productTemplateId?: string }>(event);
  const product = body.productTemplateId ? await getProduct(String(body.productTemplateId)) : undefined;
  const answers = await checkIntake(body.answers ?? {});
  const templateSetId = (await getProposalTemplate(String(body.templateSetId || product?.ruleSetId || DEFAULT_TEMPLATE_SET))).templateSetId;
  const link = body.clientId && body.projectId ? await resolveProject(String(body.clientId), String(body.projectId)) : {};
  const id = randomUUID();
  const ts = nowIso();
  const name = String(body.name ?? answers.projectName ?? 'Untitled proposal').slice(0, 200);
  const proposal: Proposal = {
    proposalId: id,
    number: await nextNumber(),
    name,
    status: 'Draft',
    ownerId: user.id,
    ownerName: user.name,
    currentVersion: 0,
    lockVersion: 1,
    templateSetId,
    ...link,
    ...(product ? { productTemplateId: product.productTemplateId, combinedBom: product.combinedBom ?? 'appendix' } : { combinedBom: 'appendix' as const }),
    sections: [],
    pages: product ? await productPages(product) : [],
    includeGeneratedCover: true,
    includeToc: true,
    createdAt: ts,
    updatedAt: ts,
    updatedBy: user.name,
  };
  await ddb.send(
    new TransactWriteCommand({
      TransactItems: [
        {
          Put: {
            TableName: env.table,
            Item: { ...keys.proposal(id), ...proposalIndexAttrs(proposal), ...proposal },
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        },
        { Put: { TableName: env.table, Item: { ...keys.intake(id), answers, updatedBy: user.name, updatedAt: ts } } },
      ],
    }),
  );
  await audit(id, user, 'create', { number: proposal.number });
  return json(201, { proposal, answers });
}

export async function listProposals(event: Event, user: User): Promise<Result> {
  const q = event.queryStringParameters ?? {};
  const status = q.status && STATUSES.includes(q.status as ProposalStatus) ? q.status : undefined;
  const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 100);
  const cursor = q.cursor ? (JSON.parse(Buffer.from(q.cursor, 'base64url').toString('utf8')) as Record<string, unknown>) : undefined;
  const mine = q.scope === 'mine';
  const res = await ddb.send(
    new QueryCommand({
      TableName: env.table,
      IndexName: mine ? 'GSI1' : 'GSI2',
      KeyConditionExpression: mine ? 'GSI1PK = :pk' : 'GSI2PK = :pk',
      ExpressionAttributeValues: { ':pk': mine ? `OWNER#${user.id}` : 'PROPOSAL', ...(status ? { ':s': status } : {}) },
      ...(status ? { FilterExpression: '#st = :s', ExpressionAttributeNames: { '#st': 'status' } } : {}),
      ScanIndexForward: false,
      Limit: limit,
      ExclusiveStartKey: cursor,
    }),
  );
  return json(200, {
    items: (res.Items ?? []).map((i) => clean<Proposal>(i)),
    cursor: res.LastEvaluatedKey ? Buffer.from(JSON.stringify(res.LastEvaluatedKey)).toString('base64url') : null,
  });
}

export async function getProposalDetail(id: string, user: User): Promise<Result> {
  const [proposal, intake, presence] = await Promise.all([
    getProposal(id),
    getItem<{ answers: IntakeAnswers; updatedAt: string; updatedBy: string }>(keys.intake(id)),
    ddb.send(
      new QueryCommand({
        TableName: env.table,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :p)',
        ExpressionAttributeValues: { ':pk': `PROP#${id}`, ':p': 'PRESENCE#' },
      }),
    ),
  ]);
  const now = Math.floor(Date.now() / 1000);
  const viewers = (presence.Items ?? [])
    .filter((p) => Number(p.ttl) > now && p.userId !== user.id)
    .map((p) => ({ userId: p.userId as string, name: p.userName as string }));
  return json(200, { proposal, answers: intake?.answers ?? {}, intakeUpdatedAt: intake?.updatedAt, viewers });
}

export async function heartbeat(id: string, user: User): Promise<Result> {
  await getProposal(id);
  await ddb.send(
    new PutCommand({
      TableName: env.table,
      Item: { ...keys.presence(id, user.id), userId: user.id, userName: user.name, ttl: Math.floor(Date.now() / 1000) + PRESENCE_TTL_S },
    }),
  );
  return json(200, { ok: true });
}

/** Bump lockVersion on META with an optimistic-lock condition; returns the transact item. */
function bumpMeta(id: string, expected: number, user: User, extra: Record<string, unknown> = {}) {
  const ts = nowIso();
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {
    ':exp': expected,
    ':one': 1,
    ':ts': ts,
    ':by': user.name,
    ':g1': ts,
    ':g2': ts,
  };
  const sets = ['updatedAt = :ts', 'updatedBy = :by', 'GSI1SK = :g1', 'GSI2SK = :g2'];
  Object.entries(extra).forEach(([k, v], i) => {
    names[`#e${i}`] = k;
    values[`:e${i}`] = v;
    sets.push(`#e${i} = :e${i}`);
  });
  return {
    Update: {
      TableName: env.table,
      Key: keys.proposal(id),
      UpdateExpression: `SET ${sets.join(', ')} ADD lockVersion :one`,
      ConditionExpression: 'lockVersion = :exp',
      ...(Object.keys(names).length ? { ExpressionAttributeNames: names } : {}),
      ExpressionAttributeValues: values,
    },
  };
}

export async function saveIntake(id: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Editor');
  const expected = ifMatch(event);
  const body = parseBody<{ answers?: IntakeAnswers }>(event);
  const answers = await checkIntake(body.answers ?? {});
  const proposal = await getProposal(id);
  const name = typeof answers.projectName === 'string' && answers.projectName ? answers.projectName : proposal.name;
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          bumpMeta(id, expected, user, { name }),
          { Put: { TableName: env.table, Item: { ...keys.intake(id), answers, updatedBy: user.name, updatedAt: nowIso() } } },
        ],
      }),
    );
  } catch (e) {
    if (isConditionFailure(e)) await staleConflict(id);
    throw e;
  }
  return json(200, { proposal: await getProposal(id), answers });
}

export async function runSelection(id: string, user: User): Promise<Result> {
  void user;
  const [proposal, intake] = await Promise.all([getProposal(id), getItem<{ answers: IntakeAnswers }>(keys.intake(id))]);
  if (!intake) throw notFound('Intake');
  const errors = validateIntake(intake.answers, { requireAll: true, schema: await getSchema() });
  const [set, templates] = await Promise.all([getProposalTemplate(proposal.templateSetId || DEFAULT_TEMPLATE_SET), listTemplates()]);
  const result = selectSections(intake.answers, set.ruleSet, templates);
  const counts = new Map(templates.map((t) => [t.templateId, t.pageCount ?? 0]));
  const rulePages = expandToPages(result.sections, (tid) => counts.get(tid) ?? 0);
  const current = proposal.pages ?? [];
  const pages = applyRuleLayout(current, rulePages);
  return json(200, { ...result, pages, diff: layoutDiff(current, pages), templateSetId: set.templateSetId, intakeErrors: errors });
}

/** Validate a client-sent layout: every page must exist in the source version it names. */
async function checkPages(proposalId: string, raw: unknown): Promise<PageRef[]> {
  if (!Array.isArray(raw) || raw.length > MAX_PAGES) throw badRequest(`pages must be an array (max ${MAX_PAGES})`);
  const pages: PageRef[] = raw.map((x: Record<string, unknown>) => {
    const src = String(x?.src ?? '');
    const v = Number(x?.v);
    const p = Number(x?.p);
    if (!src || !Number.isInteger(v) || v < 1 || !Number.isInteger(p) || p < 1) throw badRequest('Each page needs src, v and p');
    const r = typeof x.r === 'string' ? x.r.slice(0, 200) : undefined;
    return { src, v, p, ...(r ? { r } : {}) };
  });
  const seen = new Set<string>();
  for (const x of pages) {
    const k = `${x.src}#${x.p}`;
    if (seen.has(k)) throw badRequest(`Page ${x.p} of ${x.src} is in the layout twice; each page can be used once`);
    seen.add(k);
  }
  const counts = await sourcePageCounts(proposalId, pages);
  for (const x of pages) {
    if (x.p > (counts.get(`${x.src}@${x.v}`) ?? 0)) throw badRequest(`${x.src} v${x.v} has no page ${x.p}`);
  }
  return pages;
}

export async function savePages(id: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Editor');
  const expected = ifMatch(event);
  const body = parseBody<{ pages?: unknown; includeGeneratedCover?: boolean; includeToc?: boolean; combinedBom?: string; productTemplateId?: string }>(event);
  const combinedBom = body.combinedBom === 'top' || body.combinedBom === 'none' || body.combinedBom === 'appendix' ? body.combinedBom : undefined;
  await getProposal(id);
  const pages = await checkPages(id, body.pages);
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          bumpMeta(id, expected, user, {
            pages,
            includeGeneratedCover: Boolean(body.includeGeneratedCover),
            ...(body.includeToc !== undefined ? { includeToc: Boolean(body.includeToc) } : {}),
            ...(combinedBom ? { combinedBom } : {}),
            ...(body.productTemplateId ? { productTemplateId: String(body.productTemplateId).slice(0, 60) } : {}),
          }),
        ],
      }),
    );
  } catch (e) {
    if (isConditionFailure(e)) await staleConflict(id);
    throw e;
  }
  await audit(id, user, 'layout', { pages: pages.length, sources: new Set(pages.map((p) => p.src)).size });
  return json(200, { proposal: await getProposal(id) });
}

export async function setTemplateSet(id: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Editor');
  const expected = ifMatch(event);
  const { templateSetId } = parseBody<{ templateSetId?: string }>(event);
  const set = await getProposalTemplate(String(templateSetId ?? ''));
  await getProposal(id);
  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: [bumpMeta(id, expected, user, { templateSetId: set.templateSetId })] }));
  } catch (e) {
    if (isConditionFailure(e)) await staleConflict(id);
    throw e;
  }
  await audit(id, user, 'proposal-template', { templateSetId: set.templateSetId });
  return json(200, { proposal: await getProposal(id) });
}

export async function setProjectNumber(id: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Editor');
  const expected = ifMatch(event);
  const { projectNumber } = parseBody<{ projectNumber?: string }>(event);
  const value = String(projectNumber ?? '').trim().slice(0, 60);
  await getProposal(id);
  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: [bumpMeta(id, expected, user, { projectNumber: value })] }));
  } catch (e) {
    if (isConditionFailure(e)) await staleConflict(id);
    throw e;
  }
  await audit(id, user, 'project-number', { projectNumber: value });
  return json(200, { proposal: await getProposal(id) });
}

export async function setStatus(id: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Editor');
  const expected = ifMatch(event);
  const { status } = parseBody<{ status?: string }>(event);
  if (!STATUSES.includes(status as ProposalStatus)) throw badRequest(`status must be one of ${STATUSES.join(', ')}`);
  await getProposal(id);
  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: [bumpMeta(id, expected, user, { status })] }));
  } catch (e) {
    if (isConditionFailure(e)) await staleConflict(id);
    throw e;
  }
  await audit(id, user, 'status', { status });
  return json(200, { proposal: await getProposal(id) });
}

/** Freeze intake + sections into a new immutable version and queue the server compile. */
export async function compile(id: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Editor');
  const expected = ifMatch(event);
  const proposal = await getProposal(id);
  const pages = proposal.pages ?? [];
  if (!pages.length) throw badRequest('Add at least one page before compiling');
  const intake = await getItem<{ answers: IntakeAnswers }>(keys.intake(id));
  const errors = validateIntake(intake?.answers ?? {}, { requireAll: true, schema: await getSchema() });
  if (errors.length) throw badRequest('Complete the required intake fields before compiling', errors);
  // Make sure every referenced page still exists before freezing.
  await checkPages(id, pages);

  const version = proposal.currentVersion + 1;
  const ts = nowIso();
  const jobId = randomUUID();
  const ver: ProposalVersion = {
    proposalId: id,
    version,
    intakeSnapshot: intake?.answers ?? {},
    sections: [],
    pages,
    templateSetId: proposal.templateSetId,
    combinedBom: proposal.combinedBom ?? 'none',
    includeGeneratedCover: proposal.includeGeneratedCover,
    includeToc: proposal.includeToc ?? false,
    createdBy: user.name,
    createdAt: ts,
  };
  const job: CompileJob = { jobId, proposalId: id, version, status: 'queued', createdAt: ts, updatedAt: ts };
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          bumpMeta(id, expected, user, { currentVersion: version }),
          { Put: { TableName: env.table, Item: { ...keys.version(id, version), ...ver }, ConditionExpression: 'attribute_not_exists(PK)' } },
          { Put: { TableName: env.table, Item: { ...keys.job(jobId), ...job, ttl: Math.floor(Date.now() / 1000) + 30 * 86400 } } },
        ],
      }),
    );
  } catch (e) {
    if (isConditionFailure(e)) await staleConflict(id);
    throw e;
  }
  await sqs.send(new SendMessageCommand({ QueueUrl: env.queueUrl, MessageBody: JSON.stringify({ jobId, proposalId: id, version }) }));
  await audit(id, user, 'compile', { version, jobId });
  return json(202, { jobId, version, proposal: await getProposal(id) });
}

export async function listVersions(id: string): Promise<Result> {
  const res = await ddb.send(
    new QueryCommand({
      TableName: env.table,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :v)',
      ExpressionAttributeValues: { ':pk': `PROP#${id}`, ':v': 'VER#' },
      ScanIndexForward: false,
    }),
  );
  return json(200, { items: (res.Items ?? []).map((i) => clean<ProposalVersion>(i)) });
}

export async function listAudit(id: string): Promise<Result> {
  const res = await ddb.send(
    new QueryCommand({
      TableName: env.table,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :a)',
      ExpressionAttributeValues: { ':pk': `PROP#${id}`, ':a': 'AUDIT#' },
      ScanIndexForward: false,
      Limit: 100,
    }),
  );
  return json(200, { items: (res.Items ?? []).map((i) => clean(i)) });
}

async function compiledVersion(id: string, v: number): Promise<{ proposal: Proposal; ver: ProposalVersion & { compiledKey: string } }> {
  const [proposal, ver] = await Promise.all([getProposal(id), getVersion(id, v)]);
  if (!ver.compiledKey) throw conflict('This version has not finished compiling yet');
  return { proposal, ver: ver as ProposalVersion & { compiledKey: string } };
}

export async function download(id: string, v: number): Promise<Result> {
  const { proposal, ver } = await compiledVersion(id, v);
  const url = await presignGet(ver.compiledKey, `${proposal.number} ${proposal.name} v${v}.pdf`);
  return json(200, { url, pageCount: ver.pageCount, sectionPages: ver.sectionPages });
}

export async function intakeSnapshot(id: string, v: number): Promise<Result> {
  const ver = await getVersion(id, v);
  return json(200, { version: v, answers: ver.intakeSnapshot });
}

export async function extract(id: string, v: number, event: Event, user: User): Promise<Result> {
  const body = parseBody<{ templateIds?: string[]; ranges?: { from: number; to: number }[] }>(event);
  const { proposal, ver } = await compiledVersion(id, v);
  let ranges: { from: number; to: number }[] = [];
  if (Array.isArray(body.templateIds) && body.templateIds.length) {
    for (const t of body.templateIds) {
      const hits = ver.sectionPages?.filter((s) => s.templateId === t) ?? [];
      if (!hits.length) throw badRequest(`Section ${String(t)} is not in version ${v}`);
      hits.forEach((sp) => ranges.push({ from: sp.from, to: sp.to }));
    }
  } else if (Array.isArray(body.ranges) && body.ranges.length) {
    ranges = body.ranges.slice(0, 50).map((r) => ({ from: Number(r.from), to: Number(r.to) }));
  } else {
    throw badRequest('Provide templateIds or ranges');
  }
  let out: Uint8Array;
  try {
    out = await extractPages(await getObjectBytes(ver.compiledKey), ranges);
  } catch (e) {
    if (e instanceof RangeError) throw badRequest(e.message);
    throw e;
  }
  const requestId = randomUUID();
  const key = s3Keys.extract(id, requestId);
  await s3.send(new PutObjectCommand({ Bucket: env.bucket, Key: key, Body: out, ContentType: 'application/pdf' }));
  await audit(id, user, 'extract', { version: v, ranges });
  const label = body.templateIds?.length ? body.templateIds.join('+') : ranges.map((r) => `p${r.from}-${r.to}`).join('_');
  return json(200, { url: await presignGet(key, `${proposal.number} v${v} ${label}.pdf`) });
}

export async function getJob(jobId: string): Promise<Result> {
  const job = await getItem<CompileJob>(keys.job(jobId));
  if (!job) throw notFound('Job');
  const url = job.status === 'done' && job.outputKey ? await presignGet(job.outputKey) : undefined;
  return json(200, { ...job, url });
}

/** Move a proposal to another client/project. */
export async function setProject(id: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Editor');
  const expected = ifMatch(event);
  const b = parseBody<{ clientId?: string; projectId?: string }>(event);
  const link = await resolveProject(String(b.clientId ?? ''), String(b.projectId ?? ''));
  await getProposal(id);
  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: [bumpMeta(id, expected, user, link)] }));
  } catch (e) {
    if (isConditionFailure(e)) await staleConflict(id);
    throw e;
  }
  await audit(id, user, 'project', link);
  return json(200, { proposal: await getProposal(id) });
}

/** Activity across all proposals, newest first, with proposal number/name/client attached. */
export async function feed(event: Event): Promise<Result> {
  const limit = Math.min(Math.max(Number(event.queryStringParameters?.limit) || 40, 1), 100);
  const res = await ddb.send(
    new QueryCommand({
      TableName: env.table,
      IndexName: 'GSI2',
      KeyConditionExpression: 'GSI2PK = :f',
      ExpressionAttributeValues: { ':f': 'FEED' },
      ScanIndexForward: false,
      Limit: limit,
    }),
  );
  const items = (res.Items ?? []).map((i) => clean<{ proposalId: string; action: string; userName: string; at: string; detail?: unknown }>(i));
  const ids = Array.from(new Set<string>(items.map((i) => String(i.proposalId ?? "")).filter(Boolean)));
  const metas = new Map<string, Proposal | undefined>();
  await Promise.all(ids.map(async (pid) => metas.set(pid, await getItem<Proposal>(keys.proposal(pid)))));
  return json(200, {
    items: items.map((i) => {
      const p = metas.get(i.proposalId);
      return { ...i, number: p?.number, name: p?.name, clientName: p?.clientName, status: p?.status };
    }),
  });
}

import { randomUUID } from 'node:crypto';
import { PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { keys, type Client, type Project } from '@proposal/shared';
import { ddb, env, nowIso } from '../lib/aws';
import { requireRole, type User } from '../lib/auth';
import { badRequest, conflict, json, notFound, parseBody, type Event, type Result } from '../lib/http';
import { clean, getItem } from '../lib/repo';

const cleanName = (raw: unknown, what: string) => {
  const n = String(raw ?? '').trim().replace(/\s+/g, ' ').slice(0, 160);
  if (!n) throw badRequest(`${what} name is required`);
  return n;
};

export async function list(): Promise<Result> {
  const items: Client[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const res = await ddb.send(
      new QueryCommand({
        TableName: env.table,
        IndexName: 'GSI2',
        KeyConditionExpression: 'GSI2PK = :pk',
        ExpressionAttributeValues: { ':pk': 'CLIENT' },
        ExclusiveStartKey: start,
      }),
    );
    for (const i of res.Items ?? []) items.push(clean<Client>(i));
    start = res.LastEvaluatedKey;
  } while (start);
  return json(200, { items });
}

export async function create(event: Event, user: User): Promise<Result> {
  requireRole(user, 'Editor');
  const name = cleanName(parseBody<{ name?: string }>(event).name, 'Client');
  const existing = (JSON.parse(String((await list()).body)) as { items: Client[] }).items.find((c) => c.name.toLowerCase() === name.toLowerCase());
  if (existing) throw conflict(`Client "${existing.name}" already exists`, { client: existing });
  const client: Client = { clientId: randomUUID().slice(0, 8), name, createdAt: nowIso(), createdBy: user.name };
  await ddb.send(
    new PutCommand({
      TableName: env.table,
      Item: { ...keys.client(client.clientId), GSI2PK: 'CLIENT', GSI2SK: name.toLowerCase(), ...client },
      ConditionExpression: 'attribute_not_exists(PK)',
    }),
  );
  return json(201, { client });
}

export async function projects(clientId: string): Promise<Result> {
  if (!(await getItem<Client>(keys.client(clientId)))) throw notFound('Client');
  const res = await ddb.send(
    new QueryCommand({
      TableName: env.table,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :p)',
      ExpressionAttributeValues: { ':pk': `CLIENT#${clientId}`, ':p': 'PROJ#' },
    }),
  );
  return json(200, { items: (res.Items ?? []).map((i) => clean<Project>(i)) });
}

export async function createProject(clientId: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Editor');
  if (!(await getItem<Client>(keys.client(clientId)))) throw notFound('Client');
  const b = parseBody<{ name?: string; location?: string }>(event);
  const project: Project = {
    projectId: randomUUID().slice(0, 8),
    clientId,
    name: cleanName(b.name, 'Project'),
    ...(b.location ? { location: String(b.location).slice(0, 200) } : {}),
    createdAt: nowIso(),
    createdBy: user.name,
  };
  await ddb.send(new PutCommand({ TableName: env.table, Item: { ...keys.project(clientId, project.projectId), ...project } }));
  return json(201, { project });
}

/** Denormalised client/project fields stored on a proposal. */
export async function resolveProject(clientId: string, projectId: string) {
  const [client, project] = await Promise.all([getItem<Client>(keys.client(clientId)), getItem<Project>(keys.project(clientId, projectId))]);
  if (!client) throw badRequest('Unknown client');
  if (!project) throw badRequest('Unknown project for that client');
  return { clientId, clientName: client.name, projectId, projectName: project.name };
}

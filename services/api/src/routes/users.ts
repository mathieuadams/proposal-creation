import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminGetUserCommand,
  AdminListGroupsForUserCommand,
  AdminRemoveUserFromGroupCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  ListUsersInGroupCommand,
  type UserType,
} from '@aws-sdk/client-cognito-identity-provider';
import { randomInt } from 'node:crypto';
import { BatchGetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { keys, type AppUser, type Role, type UserActivity } from '@proposal/shared';
import { ddb, env } from '../lib/aws';
import { logActivity } from '../lib/repo';
import { requireRole, type User } from '../lib/auth';
import { badRequest, conflict, json, parseBody, type Event, type Result } from '../lib/http';

const idp = new CognitoIdentityProviderClient({});
const pool = () => {
  const id = process.env.USER_POOL_ID;
  if (!id) throw new Error('USER_POOL_ID is not configured');
  return id;
};
const ROLES: Role[] = ['Admin', 'Editor', 'Viewer'];

/** 16 characters: upper, lower, digits (the pool needs 12+). */
export function tempPassword(): string {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789'];
  const all = sets.join('');
  const chars = sets.map((s) => s[randomInt(s.length)]!);
  while (chars.length < 16) chars.push(all[randomInt(all.length)]!);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join('');
}

const attr = (u: UserType, n: string) => u.Attributes?.find((a) => a.Name === n)?.Value;

function toAppUser(u: UserType, role: Role): AppUser {
  return {
    username: u.Username!,
    email: attr(u, 'email') ?? u.Username!,
    ...(attr(u, 'name') ? { name: attr(u, 'name') } : {}),
    role,
    status: u.UserStatus ?? 'UNKNOWN',
    enabled: u.Enabled !== false,
    ...(u.UserCreateDate ? { createdAt: u.UserCreateDate.toISOString() } : {}),
  };
}

async function groupMembers(group: Role): Promise<Set<string>> {
  const out = new Set<string>();
  let next: string | undefined;
  do {
    const r = await idp.send(new ListUsersInGroupCommand({ UserPoolId: pool(), GroupName: group, NextToken: next }));
    for (const u of r.Users ?? []) out.add(u.Username!);
    next = r.NextToken;
  } while (next);
  return out;
}

export async function list(user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const [admins, editors] = await Promise.all([groupMembers('Admin'), groupMembers('Editor')]);
  const items: AppUser[] = [];
  let token: string | undefined;
  do {
    const r = await idp.send(new ListUsersCommand({ UserPoolId: pool(), PaginationToken: token }));
    for (const u of r.Users ?? []) items.push(toAppUser(u, admins.has(u.Username!) ? 'Admin' : editors.has(u.Username!) ? 'Editor' : 'Viewer'));
    token = r.PaginationToken;
  } while (token);
  // Last active, from the per-user "seen" items.
  for (let i = 0; i < items.length; i += 100) {
    const chunk = items.slice(i, i + 100);
    const r = await ddb.send(new BatchGetCommand({ RequestItems: { [env.table]: { Keys: chunk.map((u) => keys.userSeen(u.email)) } } }));
    for (const it of r.Responses?.[env.table] ?? []) {
      const u = chunk.find((x) => x.email.toLowerCase() === it.email);
      if (u) u.lastSeenAt = String(it.lastSeenAt);
    }
  }
  items.sort((a, b) => a.email.localeCompare(b.email));
  return json(200, { items });
}

function role(v: unknown): Role {
  if (!ROLES.includes(v as Role)) throw badRequest('role must be Admin, Editor or Viewer');
  return v as Role;
}

async function setRole(username: string, r: Role) {
  const current = await idp.send(new AdminListGroupsForUserCommand({ UserPoolId: pool(), Username: username }));
  for (const g of current.Groups ?? []) {
    if (ROLES.includes(g.GroupName as Role) && g.GroupName !== r) await idp.send(new AdminRemoveUserFromGroupCommand({ UserPoolId: pool(), Username: username, GroupName: g.GroupName! }));
  }
  if (r !== 'Viewer') await idp.send(new AdminAddUserToGroupCommand({ UserPoolId: pool(), Username: username, GroupName: r }));
}

/** Create an account: Cognito emails the temporary password, and it is shown once to the admin. */
export async function create(event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const b = parseBody<{ email?: string; name?: string; role?: string; sendEmail?: boolean }>(event);
  const email = String(b.email ?? '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw badRequest('A valid email is required');
  const r = role(b.role ?? 'Editor');
  const password = tempPassword();
  let created: UserType | undefined;
  try {
    const res = await idp.send(
      new AdminCreateUserCommand({
        UserPoolId: pool(),
        Username: email,
        TemporaryPassword: password,
        UserAttributes: [
          { Name: 'email', Value: email },
          { Name: 'email_verified', Value: 'true' },
          ...(b.name?.trim() ? [{ Name: 'name', Value: b.name.trim().slice(0, 100) }] : []),
        ],
        ...(b.sendEmail === false ? { MessageAction: 'SUPPRESS' as const } : { DesiredDeliveryMediums: ['EMAIL' as const] }),
      }),
    );
    created = res.User;
  } catch (e) {
    if ((e as { name?: string }).name === 'UsernameExistsException') throw conflict(`${email} already has an account`);
    if ((e as { name?: string }).name === 'InvalidParameterException') throw badRequest((e as Error).message);
    throw e;
  }
  await setRole(created!.Username!, r);
  await logActivity(user, 'user-create', { target: email, detail: { role: r } });
  return json(201, { user: toAppUser(created!, r), temporaryPassword: password });
}

const self = async (username: string, user: User) => {
  const u = await idp.send(new AdminGetUserCommand({ UserPoolId: pool(), Username: username }));
  return u.UserAttributes?.find((a) => a.Name === 'sub')?.Value === user.id;
};

export async function updateRole(username: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const r = role(parseBody<{ role?: string }>(event).role);
  if (r !== 'Admin' && (await self(username, user))) throw badRequest('You cannot remove your own Admin role');
  await setRole(username, r);
  await logActivity(user, 'user-role', { target: username, detail: { role: r } });
  return json(200, { ok: true, role: r });
}

/** Set a new temporary password; the user must choose their own at the next sign-in. */
export async function resetPassword(username: string, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const password = tempPassword();
  await idp.send(new AdminSetUserPasswordCommand({ UserPoolId: pool(), Username: username, Password: password, Permanent: false }));
  await logActivity(user, 'user-reset-password', { target: username });
  return json(200, { temporaryPassword: password });
}

export async function setEnabled(username: string, event: Event, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  const enabled = Boolean(parseBody<{ enabled?: boolean }>(event).enabled);
  if (!enabled && (await self(username, user))) throw badRequest('You cannot disable your own account');
  await idp.send(enabled ? new AdminEnableUserCommand({ UserPoolId: pool(), Username: username }) : new AdminDisableUserCommand({ UserPoolId: pool(), Username: username }));
  await logActivity(user, enabled ? 'user-enable' : 'user-disable', { target: username });
  return json(200, { ok: true, enabled });
}

/** A user's recent activity, newest first (Admin). */
export async function activity(username: string, user: User): Promise<Result> {
  requireRole(user, 'Admin');
  let email = username;
  if (!username.includes('@')) {
    const u = await idp.send(new AdminGetUserCommand({ UserPoolId: pool(), Username: username }));
    email = u.UserAttributes?.find((a) => a.Name === 'email')?.Value ?? username;
  }
  const key = keys.userSeen(email);
  const r = await ddb.send(
    new QueryCommand({
      TableName: env.table,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :a)',
      ExpressionAttributeValues: { ':pk': key.PK, ':a': 'A#' },
      ScanIndexForward: false,
      Limit: 200,
    }),
  );
  const items: UserActivity[] = (r.Items ?? []).map((it) => ({
    at: String(it.at),
    action: String(it.action),
    ...(it.target ? { target: String(it.target) } : {}),
    ...(it.proposalId ? { proposalId: String(it.proposalId) } : {}),
    ...(it.detail !== undefined ? { detail: it.detail } : {}),
  }));
  const seen = (await ddb.send(new BatchGetCommand({ RequestItems: { [env.table]: { Keys: [key] } } }))).Responses?.[env.table]?.[0];
  return json(200, { items, lastSeenAt: seen?.lastSeenAt });
}

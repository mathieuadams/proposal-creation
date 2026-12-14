import type { Role } from '@proposal/shared';
import { forbidden, HttpError, type Event } from './http';

export interface User {
  id: string;
  name: string;
  role: Role;
  groups: string[];
}

const RANK: Record<Role, number> = { Viewer: 0, Editor: 1, Admin: 2 };

/** HTTP API JWT authorizer flattens array claims to "[a b]" or "a,b"; accept every form. */
export function parseGroups(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw !== 'string' || !raw.trim()) return [];
  return raw
    .replace(/^\[|\]$/g, '')
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function roleFromGroups(groups: string[]): Role {
  if (groups.includes('Admin')) return 'Admin';
  if (groups.includes('Editor')) return 'Editor';
  return 'Viewer';
}

export function getUser(event: Event): User {
  const claims = event.requestContext?.authorizer?.jwt?.claims ?? {};
  const id = String(claims.sub ?? '');
  if (!id) throw new HttpError(401, 'Not signed in');
  const groups = parseGroups(claims['cognito:groups']);
  const name = String(claims.email ?? claims.username ?? claims['cognito:username'] ?? id);
  return { id, name, role: roleFromGroups(groups), groups };
}

export function requireRole(user: User, role: Role): void {
  if (RANK[user.role] < RANK[role]) throw forbidden(`${role} role required`);
}

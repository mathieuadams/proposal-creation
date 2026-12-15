import type { Role, TemplateMeta } from './types';

/** Default top level of the section library; admins can add, rename and remove categories. */
export const LIBRARY_CATEGORIES: readonly string[] = ['Engineering and Design', 'HMI', 'Control', 'FAT', 'Networking', 'ISO'];
export type LibraryCategory = string;

const LEGACY: Record<string, string> = {
  design: 'Engineering and Design',
  drawing: 'Engineering and Design',
  drawings: 'Engineering and Design',
  engineering: 'Engineering and Design',
  bom: 'Engineering and Design',
  'spare parts': 'Engineering and Design',
  commercial: 'Engineering and Design',
  hmi: 'HMI',
  control: 'Control',
  'control narrative': 'Control',
  fat: 'FAT',
  network: 'Networking',
  networking: 'Networking',
  iso: 'ISO',
};

/** The library category of a section; older free-text categories are mapped onto the list. */
export function libraryCategory(category: string | undefined, categories: readonly string[] = LIBRARY_CATEGORIES): LibraryCategory {
  const c = (category ?? '').trim();
  if (categories.includes(c)) return c;
  const legacy = LEGACY[c.toLowerCase()];
  if (legacy && categories.includes(legacy)) return legacy;
  return categories[0] ?? 'Engineering and Design';
}

/** A section of the library (e.g. "Design") that holds subsections (MET, Remote albedometer, Meter…). */
export interface SectionGroup {
  groupId: string;
  name: string;
  category: LibraryCategory;
  /** Parent section for nested sections (Design › MET station). */
  parentId?: string;
  order: number;
  createdAt: string;
  createdBy: string;
}

export interface AppUser {
  username: string;
  email: string;
  name?: string;
  role: Role;
  status: string;
  enabled: boolean;
  createdAt?: string;
  /** Last API call by this user (updated at most every few minutes). */
  lastSeenAt?: string;
}

export interface UserActivity {
  at: string;
  action: string;
  /** What it was done to, e.g. a section id or a user's email. */
  target?: string;
  proposalId?: string;
  detail?: unknown;
}

/** Category of a rule: set on the rule, else the category of the first section it adds. */
export function ruleCategory(
  rule: { category?: string; include: string[] },
  templates: Map<string, Pick<TemplateMeta, 'category'>>,
  categories: readonly string[] = LIBRARY_CATEGORIES,
): LibraryCategory {
  if (rule.category) return libraryCategory(rule.category, categories);
  const first = rule.include.map((x) => x.split(':')[0]!.trim()).find((id) => templates.has(id));
  return libraryCategory(first ? templates.get(first)!.category : undefined, categories);
}

const byOrder = (a: SectionGroup, b: SectionGroup) => a.order - b.order || a.name.localeCompare(b.name);

/** Child sections of a section (or the top-level sections of a category when parentId is undefined). */
export function childGroups(groups: SectionGroup[], category: string, parentId?: string): SectionGroup[] {
  const ids = new Set(groups.map((g) => g.groupId));
  return groups.filter((g) => g.category === category && (parentId ? g.parentId === parentId : !g.parentId || !ids.has(g.parentId))).sort(byOrder);
}

/** "Design › MET station" for a section. */
export function groupPath(groups: SectionGroup[], groupId: string | undefined): string {
  const names: string[] = [];
  const seen = new Set<string>();
  let g = groups.find((x) => x.groupId === groupId);
  while (g && !seen.has(g.groupId)) {
    seen.add(g.groupId);
    names.unshift(g.name);
    g = groups.find((x) => x.groupId === g!.parentId);
  }
  return names.join(' › ');
}

/** Every section of a category in tree order, with its depth (for indented pickers). */
export function flatGroups(groups: SectionGroup[], category: string): { group: SectionGroup; depth: number; path: string }[] {
  const out: { group: SectionGroup; depth: number; path: string }[] = [];
  const walk = (parentId: string | undefined, depth: number) => {
    for (const g of childGroups(groups, category, parentId)) {
      if (out.some((x) => x.group.groupId === g.groupId)) continue;
      out.push({ group: g, depth, path: groupPath(groups, g.groupId) });
      walk(g.groupId, depth + 1);
    }
  };
  walk(undefined, 0);
  return out;
}

/** A section and all sections below it. */
export function descendantIds(groups: SectionGroup[], groupId: string): Set<string> {
  const out = new Set([groupId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const g of groups) if (g.parentId && out.has(g.parentId) && !out.has(g.groupId)) (out.add(g.groupId), (grew = true));
  }
  return out;
}

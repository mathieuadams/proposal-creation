import type { Role, TemplateMeta } from './types';

/** Top level of the section library. */
export const LIBRARY_CATEGORIES = ['Engineering and Design', 'HMI', 'Control', 'FAT', 'Networking', 'ISO'] as const;
export type LibraryCategory = (typeof LIBRARY_CATEGORIES)[number];

const LEGACY: Record<string, LibraryCategory> = {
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

/** The library category of a section; older free-text categories are mapped onto the fixed list. */
export function libraryCategory(category: string | undefined): LibraryCategory {
  const c = (category ?? '').trim();
  if ((LIBRARY_CATEGORIES as readonly string[]).includes(c)) return c as LibraryCategory;
  return LEGACY[c.toLowerCase()] ?? 'Engineering and Design';
}

/** A section of the library (e.g. "Design") that holds subsections (MET, Remote albedometer, Meter…). */
export interface SectionGroup {
  groupId: string;
  name: string;
  category: LibraryCategory;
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
}

/** Category of a rule: set on the rule, else the category of the first section it adds. */
export function ruleCategory(rule: { category?: string; include: string[] }, templates: Map<string, Pick<TemplateMeta, 'category'>>): LibraryCategory {
  if (rule.category) return libraryCategory(rule.category);
  const first = rule.include.map((x) => x.split(':')[0]!.trim()).find((id) => templates.has(id));
  return libraryCategory(first ? templates.get(first)!.category : undefined);
}

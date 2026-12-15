import { APPENDIX_PREFIX, type Condition, type IntakeAnswers, type JsonLogic, type PageBlock, type PageRef, type RuleSet, type SectionRef, type TemplateMeta } from './types';

/**
 * Minimal JSON Logic evaluator (subset). Supported operators:
 * var, ==, !=, ===, !==, >, >=, <, <=, and, or, !, !!, in, +, -, *, if.
 * Kept in-house so the browser and Lambda run the exact same code with no dependency.
 */
export function evaluate(logic: JsonLogic, data: IntakeAnswers): unknown {
  if (logic === null || typeof logic !== 'object') return logic;
  if (Array.isArray(logic)) return logic.map((l) => evaluate(l, data));
  const ops = Object.keys(logic);
  if (ops.length !== 1) throw new Error(`Rule node must have exactly one operator, got: ${ops.join(',')}`);
  const op = ops[0]!;
  const rawArgs = (logic as Record<string, JsonLogic>)[op];
  const args: JsonLogic[] = Array.isArray(rawArgs) ? rawArgs : [rawArgs as JsonLogic];

  if (op === 'and') {
    let last: unknown = true;
    for (const a of args) {
      last = evaluate(a, data);
      if (!truthy(last)) return last;
    }
    return last;
  }
  if (op === 'or') {
    let last: unknown = false;
    for (const a of args) {
      last = evaluate(a, data);
      if (truthy(last)) return last;
    }
    return last;
  }
  if (op === 'if') {
    for (let i = 0; i + 1 < args.length; i += 2) {
      if (truthy(evaluate(args[i]!, data))) return evaluate(args[i + 1]!, data);
    }
    return args.length % 2 === 1 ? evaluate(args[args.length - 1]!, data) : null;
  }

  const v = args.map((a) => evaluate(a, data));
  switch (op) {
    case 'var': {
      const key = String(v[0] ?? '');
      const fallback = v.length > 1 ? v[1] : null;
      if (key === '') return data;
      const val = key.split('.').reduce<unknown>((acc, k) => (acc == null ? acc : (acc as Record<string, unknown>)[k]), data);
      return val === undefined || val === '' ? fallback : val;
    }
    case '==':
      // eslint-disable-next-line eqeqeq
      return looseEq(v[0], v[1]);
    case '!=':
      return !looseEq(v[0], v[1]);
    case '===':
      return v[0] === v[1];
    case '!==':
      return v[0] !== v[1];
    case '>':
      return num(v[0]) > num(v[1]);
    case '>=':
      return num(v[0]) >= num(v[1]);
    case '<':
      return v.length === 3 ? num(v[0]) < num(v[1]) && num(v[1]) < num(v[2]) : num(v[0]) < num(v[1]);
    case '<=':
      return v.length === 3 ? num(v[0]) <= num(v[1]) && num(v[1]) <= num(v[2]) : num(v[0]) <= num(v[1]);
    case '!':
      return !truthy(v[0]);
    case '!!':
      return truthy(v[0]);
    case 'in': {
      const hay = v[1];
      if (Array.isArray(hay)) return hay.includes(v[0] as never);
      if (typeof hay === 'string') return hay.includes(String(v[0]));
      return false;
    }
    case '+':
      return v.reduce<number>((s, x) => s + num(x), 0);
    case '-':
      return v.length === 1 ? -num(v[0]) : num(v[0]) - num(v[1]);
    case '*':
      return v.reduce<number>((s, x) => s * num(x), 1);
    default:
      throw new Error(`Unsupported rule operator: ${op}`);
  }
}

function num(x: unknown): number {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}

function truthy(x: unknown): boolean {
  if (Array.isArray(x)) return x.length > 0;
  return Boolean(x);
}

function looseEq(a: unknown, b: unknown): boolean {
  if (a == null || b == null) return a == b;
  if (typeof a === 'number' || typeof b === 'number') return num(a) === num(b);
  return String(a) === String(b);
}

export interface SelectionResult {
  sections: SectionRef[];
  /** Template ids a rule asked for but that are not in the library (or are retired). */
  missing: { templateId: string; ruleIds: string[] }[];
  firedRules: string[];
}

/** Parse "1-3,6" into [1,2,3,6]. Throws on malformed input. */
export function parsePageList(spec: string): number[] {
  const out: number[] = [];
  for (const part of spec.split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part);
    if (!m) throw new Error(`Bad page list "${spec}"`);
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (a < 1 || b < a || b - a > 2000) throw new Error(`Bad page range "${part}"`);
    for (let i = a; i <= b; i++) out.push(i);
  }
  return out;
}

/** Turn [1,2,3,6] back into "1-3,6". */
export function formatPageList(pages: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j]! + 1) j++;
    parts.push(j > i ? `${pages[i]}-${pages[j]}` : String(pages[i]));
    i = j;
  }
  return parts.join(',');
}

/** "SDD-07-ARCH:1-3" -> { templateId: "SDD-07-ARCH", pages: [1,2,3] } */
export function parseInclude(entry: string): { templateId: string; pages?: number[] } {
  const i = entry.indexOf(':');
  if (i < 0) return { templateId: entry.trim() };
  return { templateId: entry.slice(0, i).trim(), pages: parsePageList(entry.slice(i + 1)) };
}

/** Build the JSON Logic for a rule from its editable conditions. */
export function buildWhen(conditions: Condition[] = [], match: 'all' | 'any' | 'always' = 'all'): JsonLogic {
  if (match === 'always' || conditions.length === 0) return true;
  const parts: JsonLogic[] = conditions.map((c): JsonLogic => {
    const v: JsonLogic = { var: c.field };
    const val = (c.value ?? '') as JsonLogic;
    switch (c.op) {
      case 'eq':
        return { '==': [v, val] };
      case 'neq':
        return { '!=': [v, val] };
      case 'in':
        return { in: [v, (Array.isArray(c.value) ? c.value : String(c.value ?? '').split(',').map((x) => x.trim())) as JsonLogic] };
      case 'gt':
        return { '>': [v, val] };
      case 'gte':
        return { '>=': [v, val] };
      case 'lt':
        return { '<': [v, val] };
      case 'lte':
        return { '<=': [v, val] };
      case 'filled':
        return { '!!': [v] };
      case 'empty':
        return { '!': [v] };
      default:
        throw new Error(`Unknown condition operator ${String(c.op)}`);
    }
  });
  return parts.length === 1 ? parts[0]! : { [match === 'any' ? 'or' : 'and']: parts };
}

/** Run every rule against the intake and return the ordered section list. */
export function selectSections(intake: IntakeAnswers, ruleSet: RuleSet, templates: TemplateMeta[]): SelectionResult {
  const byId = new Map(templates.filter((t) => t.status !== 'retired').map((t) => [t.templateId, t]));
  const hits = new Map<string, { ruleIds: string[]; pages?: Set<number>; all: boolean }>();
  const firedRules: string[] = [];
  for (const rule of ruleSet.rules) {
    if (!truthy(evaluate(rule.when, intake))) continue;
    firedRules.push(rule.id);
    for (const entry of rule.include) {
      const inc = parseInclude(entry);
      const h = hits.get(inc.templateId) ?? { ruleIds: [], all: false };
      h.ruleIds.push(rule.id);
      if (!inc.pages) h.all = true;
      else {
        h.pages ??= new Set();
        inc.pages.forEach((p) => h.pages!.add(p));
      }
      hits.set(inc.templateId, h);
    }
  }
  const sections: SectionRef[] = [];
  const missing: SelectionResult['missing'] = [];
  for (const [templateId, h] of hits) {
    const t = byId.get(templateId);
    if (!t) {
      missing.push({ templateId, ruleIds: h.ruleIds });
      continue;
    }
    const pages = h.all || !h.pages ? undefined : [...h.pages].filter((p) => !t.pageCount || p <= t.pageCount).sort((a, b) => a - b);
    sections.push({
      templateId,
      templateVersion: t.latestVersion,
      order: t.defaultOrder,
      source: 'rule',
      ruleIds: h.ruleIds,
      ...(pages ? { pages } : {}),
    });
  }
  sections.sort((a, b) => a.order - b.order || a.templateId.localeCompare(b.templateId));
  return { sections: renumber(sections), missing, firedRules };
}

/** Re-number orders as 10, 20, 30… after a reorder. */
export function renumber(sections: SectionRef[]): SectionRef[] {
  return sections.map((s, i) => ({ ...s, order: (i + 1) * 10 }));
}

/** Expand selected sections into a page layout. `pageCounts` maps "id@version" (or id) to page count. */
export function expandToPages(sections: SectionRef[], pageCount: (templateId: string, version: number) => number): PageRef[] {
  const out: PageRef[] = [];
  for (const s of sections) {
    const n = pageCount(s.templateId, s.templateVersion);
    const pages = s.pages ?? Array.from({ length: n }, (_, i) => i + 1);
    const r = s.source === 'manual' ? 'manual' : (s.ruleIds ?? []).join(',');
    for (const p of pages) if (p >= 1 && p <= n) out.push({ src: s.templateId, v: s.templateVersion, p, r });
  }
  return out;
}

/**
 * New layout after re-running the rules: rule pages first (in template order), then pages that
 * were added by hand and are not already present, then appendix pages, each in their previous order.
 */
export function applyRuleLayout(current: PageRef[], fromRules: PageRef[]): PageRef[] {
  const key = (x: PageRef) => `${x.src}@${x.v}#${x.p}`;
  const seen = new Set(fromRules.map(key));
  const manual = current.filter((x) => !x.src.startsWith(APPENDIX_PREFIX) && x.r === 'manual' && !seen.has(key(x)));
  const appendix = current.filter((x) => x.src.startsWith(APPENDIX_PREFIX));
  return [...fromRules, ...manual, ...appendix];
}

/** Group consecutive pages from the same source version; from/to are 1-based positions in the layout. */
export function groupBlocks(pages: PageRef[], offset = 0): PageBlock[] {
  const blocks: PageBlock[] = [];
  pages.forEach((x, i) => {
    const last = blocks[blocks.length - 1];
    if (last && last.src === x.src && last.v === x.v) {
      last.to = offset + i + 1;
      last.pages.push(x.p);
    } else blocks.push({ src: x.src, v: x.v, from: offset + i + 1, to: offset + i + 1, pages: [x.p] });
  });
  return blocks;
}

/** What changed between two layouts, by source. */
export function layoutDiff(before: PageRef[], after: PageRef[]): { added: string[]; removed: string[]; changed: string[] } {
  const summarise = (l: PageRef[]) => {
    const m = new Map<string, string>();
    for (const x of l) m.set(x.src, `${m.get(x.src) ?? ''}${x.v}.${x.p},`);
    return m;
  };
  const a = summarise(before);
  const b = summarise(after);
  return {
    added: [...b.keys()].filter((k) => !a.has(k)),
    removed: [...a.keys()].filter((k) => !b.has(k)),
    changed: [...b.keys()].filter((k) => a.has(k) && a.get(k) !== b.get(k)),
  };
}

/**
 * Move every page of `src` to version `newV`. A run that held the whole old version
 * (pages 1..N in order) becomes the whole new version, so added pages are picked up;
 * a hand-picked subset keeps its page numbers (minus any past the new page count).
 */
export function upgradeSource(
  layout: PageRef[],
  src: string,
  newV: number,
  newCount: number,
  oldCount: (v: number) => number | undefined,
): PageRef[] {
  const out: PageRef[] = [];
  let i = 0;
  while (i < layout.length) {
    const x = layout[i]!;
    if (x.src !== src) {
      out.push(x);
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < layout.length && layout[j + 1]!.src === src && layout[j + 1]!.v === x.v) j++;
    const run = layout.slice(i, j + 1);
    const n = oldCount(x.v);
    const whole = n !== undefined && run.length === n && run.every((r, k) => r.p === k + 1);
    if (whole) for (let p = 1; p <= newCount; p++) out.push({ ...x, v: newV, p });
    else for (const r of run) if (r.p <= newCount) out.push({ ...r, v: newV });
    i = j + 1;
  }
  return out;
}

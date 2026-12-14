import type { IntakeAnswers, JsonLogic, RuleSet, SectionRef, TemplateMeta } from './types';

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

/** Run every rule against the intake and return the ordered section list. */
export function selectSections(intake: IntakeAnswers, ruleSet: RuleSet, templates: TemplateMeta[]): SelectionResult {
  const byId = new Map(templates.filter((t) => t.status !== 'retired').map((t) => [t.templateId, t]));
  const hits = new Map<string, string[]>();
  const firedRules: string[] = [];
  for (const rule of ruleSet.rules) {
    if (!truthy(evaluate(rule.when, intake))) continue;
    firedRules.push(rule.id);
    for (const id of rule.include) hits.set(id, [...(hits.get(id) ?? []), rule.id]);
  }
  const sections: SectionRef[] = [];
  const missing: SelectionResult['missing'] = [];
  for (const [templateId, ruleIds] of hits) {
    const t = byId.get(templateId);
    if (!t) {
      missing.push({ templateId, ruleIds });
      continue;
    }
    sections.push({ templateId, templateVersion: t.latestVersion, order: t.defaultOrder, source: 'rule', ruleIds });
  }
  sections.sort((a, b) => a.order - b.order || a.templateId.localeCompare(b.templateId));
  return { sections: renumber(sections), missing, firedRules };
}

/** Re-number orders as 10, 20, 30… after a reorder. */
export function renumber(sections: SectionRef[]): SectionRef[] {
  return sections.map((s, i) => ({ ...s, order: (i + 1) * 10 }));
}

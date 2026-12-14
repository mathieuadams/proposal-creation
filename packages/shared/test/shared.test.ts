import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { defaultRules, evaluate, extractPages, mergeSections, selectSections, validateIntake, normaliseIntake } from '../src/index';
import { walkerIntake } from '../src/fixtures';
import type { TemplateMeta } from '../src/types';

const here = dirname(fileURLToPath(import.meta.url));
const seedDir = join(here, '../../../seed/templates');
const manifest = JSON.parse(readFileSync(join(seedDir, 'manifest.json'), 'utf8')) as Array<
  TemplateMeta & { sourcePages: string; pageCount: number }
>;
const templates: TemplateMeta[] = manifest.map((m) => ({ ...m, latestVersion: 1, status: 'active' }));

describe('rules engine', () => {
  it('evaluates basic operators', () => {
    expect(evaluate({ '==': [{ var: 'a' }, 'x'] }, { a: 'x' })).toBe(true);
    expect(evaluate({ '>': [{ '+': [{ var: 'a' }, { var: 'b' }] }, 0] }, { a: '2', b: null })).toBe(true);
    expect(evaluate({ in: [{ var: 'a' }, ['PV', 'Hybrid']] }, { a: 'BESS' })).toBe(false);
    expect(evaluate({ and: [true, { '!': [false] }] }, {})).toBe(true);
  });

  it('rejects unknown operators', () => {
    expect(() => evaluate({ eval: ['1'] } as never, {})).toThrow();
  });

  it('selects all 18 Walker sections in source order', () => {
    const r = selectSections(walkerIntake, defaultRules, templates);
    expect(r.missing).toEqual([]);
    expect(r.sections.map((s) => s.templateId)).toEqual(manifest.map((m) => m.templateId));
    expect(r.sections.map((s) => s.order)).toEqual(manifest.map((_, i) => (i + 1) * 10));
  });

  it('swapping HMI to True SCADA swaps exactly one section', () => {
    const r = selectSections({ ...walkerIntake, hmiPreference: 'True SCADA' }, defaultRules, templates);
    const ids = r.sections.map((s) => s.templateId);
    expect(ids).not.toContain('SDD-08-IGNITION');
    expect(ids).toHaveLength(17);
    expect(r.missing).toEqual([{ templateId: 'SDD-08-TRUESCADA', ruleIds: ['R-HMI-TS'] }]);
  });

  it('drops field panels and fiber when there are no FNEs', () => {
    const ids = selectSections({ ...walkerIntake, pvFneCount: 0 }, defaultRules, templates).sections.map((s) => s.templateId);
    expect(ids).not.toContain('DWG-01-FIELDPANEL');
    expect(ids).not.toContain('DWG-04-FIBER');
  });
});

describe('intake validation', () => {
  it('accepts the Walker intake', () => {
    expect(validateIntake(walkerIntake, { requireAll: true })).toEqual([]);
  });
  it('flags bad values and unknown keys', () => {
    const errs = validateIntake({ siteType: 'Nuclear', mwRating: 'abc', bogus: 'x' });
    expect(errs.map((e) => e.key).sort()).toEqual(['bogus', 'mwRating', 'siteType']);
  });
  it('normalises numbers', () => {
    expect(normaliseIntake({ mwRating: '80', projectName: '' })).toEqual({ mwRating: 80 });
  });
});

describe('pdf merge', () => {
  it('merges the 18 Walker sections into 76 pages with correct section ranges', async () => {
    const inputs = manifest.map((m) => ({ templateId: m.templateId, bytes: readFileSync(join(seedDir, `${m.templateId}.pdf`)) }));
    const out = await mergeSections(inputs);
    expect(out.pageCount).toBe(76);
    const ign = out.sectionPages.find((s) => s.templateId === 'SDD-08-IGNITION')!;
    expect(ign).toEqual({ templateId: 'SDD-08-IGNITION', from: 23, to: 42 });
    const extracted = await extractPages(out.bytes, [{ from: 23, to: 42 }]);
    expect(extracted.byteLength).toBeGreaterThan(0);
    await expect(extractPages(out.bytes, [{ from: 70, to: 80 }])).rejects.toThrow(RangeError);
  }, 60_000);
});

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  applyRuleLayout,
  buildWhen,
  defaultRules,
  evaluate,
  expandToPages,
  extractPages,
  formatPageList,
  groupBlocks,
  mergePages,
  mergeSections,
  normaliseIntake,
  parsePageList,
  renderTextDoc,
  upgradeSource,
  selectSections,
  validateIntake,
} from '../src/index';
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

describe('page layouts', () => {
  const count = (id: string) => manifest.find((m) => m.templateId === id)!.pageCount;

  it('parses and formats page lists', () => {
    expect(parsePageList('1-3, 6')).toEqual([1, 2, 3, 6]);
    expect(formatPageList([1, 2, 3, 6, 8, 9])).toBe('1-3,6,8-9');
    expect(() => parsePageList('3-1')).toThrow();
  });

  it('builds the same logic from conditions as hand-written JSON Logic', () => {
    const when = buildWhen([{ field: 'pvFneCount', op: 'gt', value: 0 }, { field: 'bessFneCount', op: 'gt', value: 0 }], 'any');
    expect(evaluate(when, { pvFneCount: 0, bessFneCount: 2 })).toBe(true);
    expect(evaluate(when, { pvFneCount: 0 })).toBe(false);
    expect(buildWhen([], 'always')).toBe(true);
  });

  it('includes a page subset of a template', () => {
    const rules = { version: 1, rules: [{ id: 'R1', description: '', when: true, include: ['SDD-07-ARCH:2-3', 'SDD-07-ARCH:9'] }] };
    const sel = selectSections({}, rules, templates);
    expect(sel.sections[0]!.pages).toEqual([2, 3, 9]);
    expect(expandToPages(sel.sections, (id) => count(id)).map((p) => p.p)).toEqual([2, 3, 9]);
  });

  it('expands Walker to 76 pages and keeps manual and appendix pages when rules re-run', () => {
    const sel = selectSections(walkerIntake, defaultRules, templates);
    const pages = expandToPages(sel.sections, (id) => count(id));
    expect(pages).toHaveLength(76);
    const withExtras = [...pages, { src: 'X-EXTRA', v: 1, p: 1, r: 'manual' }, { src: 'APPX:abc', v: 1, p: 1 }];
    const rerun = applyRuleLayout(withExtras, expandToPages(selectSections({ ...walkerIntake, pvFneCount: 0 }, defaultRules, templates).sections, (id) => count(id)));
    expect(rerun.at(-1)!.src).toBe('APPX:abc');
    expect(rerun.at(-2)!.src).toBe('X-EXTRA');
    expect(rerun.some((p) => p.src === 'DWG-04-FIBER')).toBe(false);
  });

  it('merges a reordered page layout and groups blocks', async () => {
    const sources = new Map(manifest.map((m) => [`${m.templateId}@1`, readFileSync(join(seedDir, `${m.templateId}.pdf`))]));
    const layout = [
      { src: 'SDD-08-IGNITION', v: 1, p: 3 },
      { src: 'SDD-08-IGNITION', v: 1, p: 1 },
      { src: 'SDD-00-COVER', v: 1, p: 1 },
    ];
    const out = await mergePages(sources, layout);
    expect(out.pageCount).toBe(3);
    expect(groupBlocks(layout).map((b) => [b.src, b.from, b.to, b.pages.join('/')])).toEqual([
      ['SDD-08-IGNITION', 1, 2, '3/1'],
      ['SDD-00-COVER', 3, 3, '1'],
    ]);
  });

  it('renders free-form text to PDF pages', async () => {
    const md = ['# Clarifications', 'Some **bold** words in a paragraph \u2192 arrows become ASCII.', '', '- first', '- second', '', '| Item | Response |', '| --- | --- |', '| NERC CIP | Not included |'].join('\n');
    const long = Array.from({ length: 120 }, (_, i) => `Line ${i} of a long appendix paragraph.`).join('\n\n');
    expect((await renderTextDoc(md)).pageCount).toBe(1);
    expect((await renderTextDoc(long)).pageCount).toBeGreaterThan(1);
  });
});

describe('template upgrades', () => {
  it('a whole template picks up added pages; a subset keeps its pages', () => {
    const whole = [1, 2, 3, 4, 5].map((p) => ({ src: 'T', v: 1, p }));
    expect(upgradeSource(whole, 'T', 2, 8, () => 5).map((x) => `${x.v}.${x.p}`)).toEqual(['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7', '2.8']);
    const subset = [{ src: 'A', v: 1, p: 1 }, { src: 'T', v: 1, p: 3 }, { src: 'T', v: 1, p: 1 }];
    expect(upgradeSource(subset, 'T', 2, 2, () => 5).map((x) => `${x.src}${x.v}.${x.p}`)).toEqual(['A1.1', 'T2.1']);
  });
});

import { aggregateBom, bomMarkdown, parseBomCsv } from '../src/bom';

describe('bill of materials', () => {
  it('parses both sample BOMs and sums overlapping parts', async () => {
    const read = (n: string) => readFileSync(join(seedDir, '..', 'boms', `${n}.csv`), 'utf8');
    const a = parseBomCsv(read('DWG-01-FIELDPANEL'));
    const b = parseBomCsv(read('DWG-02-RACK'));
    expect(a.errors).toEqual([]);
    expect(b.errors).toEqual([]);
    const rows = aggregateBom([
      { src: 'DWG-01-FIELDPANEL', lines: a.lines },
      { src: 'DWG-02-RACK', lines: b.lines },
    ]);
    const sw = rows.find((r) => r.partNumber === 'IE-3100-8T2C-E')!;
    expect(sw.qty).toBe(23);
    expect(sw.usedIn.map((u) => u.src)).toEqual(['DWG-01-FIELDPANEL', 'DWG-02-RACK']);
    expect(rows.find((r) => r.partNumber === 'FP-LCLC-SM-1M')!.qty).toBe(66);
    expect(rows).toHaveLength(a.lines.length + b.lines.length - 3);
    expect((await renderTextDoc(bomMarkdown(rows))).pageCount).toBeGreaterThan(0);
  });
  it('accepts loose headers and reports bad quantities', () => {
    const r = parseBomCsv('MPN;Mfr;Quantity\nX1;Acme;3\nX2;Acme;lots');
    expect(r.lines).toEqual([{ partNumber: 'X1', manufacturer: 'Acme', description: '', qty: 3 }]);
    expect(r.errors).toHaveLength(1);
  });
});

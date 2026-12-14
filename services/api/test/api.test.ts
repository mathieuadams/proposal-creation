import { describe, expect, it } from 'vitest';
import { parseGroups, roleFromGroups } from '../src/lib/auth';
import { normalisePath } from '../src/handler';

describe('auth', () => {
  it('parses every group claim format', () => {
    expect(parseGroups('[Admin Editor]')).toEqual(['Admin', 'Editor']);
    expect(parseGroups('Editor,Viewer')).toEqual(['Editor', 'Viewer']);
    expect(parseGroups(['Admin'])).toEqual(['Admin']);
    expect(parseGroups(undefined)).toEqual([]);
  });
  it('picks the highest role', () => {
    expect(roleFromGroups(['Editor', 'Admin'])).toBe('Admin');
    expect(roleFromGroups(['Editor'])).toBe('Editor');
    expect(roleFromGroups([])).toBe('Viewer');
  });
});

describe('routing', () => {
  it('normalises root and prefix mode paths', () => {
    expect(normalisePath('/api/v1/proposals')).toBe('/proposals');
    expect(normalisePath('/proposals/api/v1/proposals/')).toBe('/proposals');
    expect(normalisePath('/api/v1/templates/SDD-08-IGNITION/versions/1/url')).toBe('/templates/SDD-08-IGNITION/versions/1/url');
  });
});

import { normaliseRules } from '../src/routes/proposalTemplates';
import { evaluate } from '@proposal/shared';

describe('proposal template rules', () => {
  it('rebuilds logic from editor conditions', () => {
    const [r] = normaliseRules([
      { id: 'R-NERC', description: 'NERC', match: 'all', conditions: [{ field: 'nercCip', op: 'eq', value: 'Yes' }], include: ['SDD-13-NERC:1-2'] },
    ]);
    expect(evaluate(r!.when, { nercCip: 'Yes' })).toBe(true);
    expect(evaluate(r!.when, { nercCip: 'No' })).toBe(false);
  });
  it('rejects unknown fields, bad page lists and empty rules', () => {
    expect(() => normaliseRules([{ id: 'A', match: 'all', conditions: [{ field: 'nope', op: 'eq', value: 1 }], include: ['X'] }])).toThrow();
    expect(() => normaliseRules([{ id: 'A', match: 'always', include: ['X:3-1'] }])).toThrow();
    expect(() => normaliseRules([{ id: 'A', match: 'all', conditions: [], include: ['X'] }])).toThrow();
  });
});

import { normaliseFields } from '../src/routes/schema';
import { intakeSchema } from '@proposal/shared';

describe('intake field editor', () => {
  it('keeps existing fields, allows new drop-downs and hiding', () => {
    const fields = [...intakeSchema.fields.map((f) => (f.key === 'nercCip' ? { ...f, hidden: true } : f)), { section: 'project', key: 'meterBrand', label: 'Meter brand', type: 'select' as const, required: false, options: ['SEL', 'ION', 'SEL'] }];
    const out = normaliseFields(fields, intakeSchema);
    expect(out.find((f) => f.key === 'meterBrand')!.options).toEqual(['SEL', 'ION']);
    expect(out.find((f) => f.key === 'nercCip')!.hidden).toBe(true);
  });
  it('refuses deleting a field or an empty drop-down', () => {
    expect(() => normaliseFields(intakeSchema.fields.slice(1), intakeSchema)).toThrow();
    expect(() => normaliseFields([...intakeSchema.fields, { section: 'project', key: 'x1', label: 'X', type: 'select', required: false, options: [] }], intakeSchema)).toThrow();
  });
});

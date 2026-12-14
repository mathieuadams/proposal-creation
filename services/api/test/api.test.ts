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

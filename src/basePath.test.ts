import { describe, expect, it } from 'vitest';
import { assertDeployEnv, normalizeBase, publicUrl, routerBasename } from './basePath';

describe('normalizeBase', () => {
  it('defaults to the root', () => {
    expect(normalizeBase(undefined)).toBe('/');
    expect(normalizeBase('')).toBe('/');
    expect(normalizeBase('  ')).toBe('/');
    expect(normalizeBase('/')).toBe('/');
  });
  it('adds the missing slashes', () => {
    expect(normalizeBase('belegbuch')).toBe('/belegbuch/');
    expect(normalizeBase('/belegbuch')).toBe('/belegbuch/');
    expect(normalizeBase('belegbuch/')).toBe('/belegbuch/');
    expect(normalizeBase('/a/b/')).toBe('/a/b/');
  });
  it('rejects paths that would break asset URLs', () => {
    for (const bad of ['a b', 'a?b', 'a#b', '../x', 'a//b', 'a\\b']) {
      expect(() => normalizeBase(bad)).toThrow(/not a valid path/);
    }
  });
});

describe('routerBasename', () => {
  it('is undefined at the root and has no trailing slash elsewhere', () => {
    expect(routerBasename('/')).toBeUndefined();
    expect(routerBasename('/belegbuch/')).toBe('/belegbuch');
    expect(routerBasename('belegbuch')).toBe('/belegbuch');
  });
});

describe('publicUrl', () => {
  it('puts the base in front of a public file', () => {
    expect(publicUrl('/', 'tesseract/worker.min.js')).toBe('/tesseract/worker.min.js');
    expect(publicUrl('/belegbuch/', 'tesseract/')).toBe('/belegbuch/tesseract/');
    expect(publicUrl('/belegbuch/', '/tesseract/')).toBe('/belegbuch/tesseract/');
  });
});

describe('assertDeployEnv', () => {
  it('refuses a service-role key, which would be public in the page', () => {
    const payload = btoa(JSON.stringify({ role: 'service_role' }));
    expect(() => assertDeployEnv({ VITE_SUPABASE_URL: 'https://x', VITE_SUPABASE_ANON_KEY: `h.${payload}.s` })).toThrow(/service-role/);
    expect(() => assertDeployEnv({ VITE_SUPABASE_URL: 'https://x', VITE_SUPABASE_ANON_KEY: 'sb_secret_abc' })).toThrow(/service-role/);
  });
  it('accepts a complete configuration', () => {
    expect(() => assertDeployEnv({ VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_ANON_KEY: 'k' })).not.toThrow();
  });
  it('names every missing value', () => {
    expect(() => assertDeployEnv({})).toThrow(/VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY not set/);
    expect(() => assertDeployEnv({ VITE_SUPABASE_URL: 'https://x', VITE_SUPABASE_ANON_KEY: '  ' })).toThrow(/VITE_SUPABASE_ANON_KEY not set/);
  });
});

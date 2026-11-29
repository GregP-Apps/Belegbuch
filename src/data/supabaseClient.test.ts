import { describe, expect, test } from 'vitest';
import { createConfiguredRepo, isPrivilegedKey, supabaseSettings } from './supabaseClient';

const jwt = (role: string) => {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: 'supabase', role })}.signature`;
};

describe('supabase configuration', () => {
  test('both variables are needed', () => {
    expect(supabaseSettings({})).toBeNull();
    expect(supabaseSettings({ VITE_SUPABASE_URL: 'https://x.supabase.co' })).toBeNull();
    expect(supabaseSettings({ VITE_SUPABASE_ANON_KEY: 'k' })).toBeNull();
    expect(supabaseSettings({ VITE_SUPABASE_URL: ' ', VITE_SUPABASE_ANON_KEY: 'k' })).toBeNull();
    expect(supabaseSettings({ VITE_SUPABASE_URL: ' https://x.supabase.co ', VITE_SUPABASE_ANON_KEY: ' k ' }))
      .toEqual({ url: 'https://x.supabase.co', anonKey: 'k' });
  });

  test('not configured: no repo (the app falls back to the demo)', () => {
    expect(createConfiguredRepo({})).toBeNull();
  });

  test('a service-role key is recognised and refused', () => {
    expect(isPrivilegedKey(jwt('service_role'))).toBe(true);
    expect(isPrivilegedKey('sb_secret_abc')).toBe(true);
    expect(isPrivilegedKey(jwt('anon'))).toBe(false);
    expect(isPrivilegedKey('sb_publishable_abc')).toBe(false);
    expect(isPrivilegedKey('not a jwt')).toBe(false);
    expect(() => createConfiguredRepo({ VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_ANON_KEY: jwt('service_role') }))
      .toThrow('service-role');
  });

  test('configured: a repo', () => {
    const repo = createConfiguredRepo({ VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_ANON_KEY: jwt('anon') });
    expect(repo).not.toBeNull();
    expect(typeof repo?.listReceipts).toBe('function');
  });
});

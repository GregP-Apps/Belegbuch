import { createClient } from '@supabase/supabase-js';
import type { Repo } from './repo';
import { createSupabaseRepo } from './supabaseRepo';

export interface SupabaseEnv {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
}

export interface SupabaseSettings { url: string; anonKey: string }

/** The project settings, or null when the app is not configured (then it runs as a demo). */
export function supabaseSettings(env: SupabaseEnv): SupabaseSettings | null {
  const url = env.VITE_SUPABASE_URL?.trim();
  const anonKey = env.VITE_SUPABASE_ANON_KEY?.trim();
  return url && anonKey ? { url, anonKey } : null;
}

/**
 * True for a key that bypasses all access rules (the "service role" / secret key). It must never be
 * shipped in a web app, so the app refuses to start with one.
 */
export function isPrivilegedKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  const payload = key.split('.')[1];
  if (!payload) return false;
  try {
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    return (JSON.parse(json) as { role?: string }).role === 'service_role';
  } catch {
    return false;
  }
}

/** The Supabase repo when configured, else null. Throws when the key is a privileged one. */
export function createConfiguredRepo(env: SupabaseEnv): Repo | null {
  const settings = supabaseSettings(env);
  if (!settings) return null;
  if (isPrivilegedKey(settings.anonKey)) {
    throw new Error('VITE_SUPABASE_ANON_KEY must be the public (anon) key, never the service-role key');
  }
  return createSupabaseRepo(createClient(settings.url, settings.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  }));
}

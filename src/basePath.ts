import { isPrivilegedKey } from './data/supabaseClient';

/**
 * Where the app is served from. "/" for a domain of its own (Cloudflare Pages, local dev),
 * "/<repository>/" for GitHub Pages project sites. Set through VITE_BASE_PATH at build time.
 */

/** "", "/", "belegbuch", "/belegbuch" or "/belegbuch/" become "/" or "/belegbuch/". */
export function normalizeBase(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim().replace(/^\/+|\/+$/g, '');
  if (trimmed === '') return '/';
  if (/[\s?#\\]|\.\.|\/\//.test(trimmed)) {
    throw new Error(`VITE_BASE_PATH is not a valid path: "${raw}"`);
  }
  return `/${trimmed}/`;
}

/** The `basename` for the router: no trailing slash, undefined for the root. */
export function routerBasename(base: string): string | undefined {
  const b = normalizeBase(base);
  return b === '/' ? undefined : b.slice(0, -1);
}

/** Absolute URL path of a file in `public/`, for example publicUrl('/', 'tesseract/') = "/tesseract/". */
export function publicUrl(base: string, path: string): string {
  return normalizeBase(base) + path.replace(/^\/+/, '');
}

export interface DeployEnv {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
}

/**
 * For the publishing build: both Supabase values must be present, otherwise the app would be
 * published as the in-memory demo. Throws with a message that says what to do.
 */
export function assertDeployEnv(env: DeployEnv): void {
  const missing = (['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'] as const)
    .filter((k) => !env[k]?.trim());
  if (missing.length > 0) {
    throw new Error(
      `Build stopped: ${missing.join(' and ')} not set. Without them the app would be published as ` +
        'the demo (no data is saved). Set them as GitHub repository variables/secrets, see docs/betrieb.md.',
    );
  }
  if (isPrivilegedKey(env.VITE_SUPABASE_ANON_KEY!.trim())) {
    throw new Error(
      'Build stopped: VITE_SUPABASE_ANON_KEY is the service-role (secret) key. It would be readable by ' +
        'everyone in the published page. Use the public anon key, see docs/betrieb.md.',
    );
  }
}

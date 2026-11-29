/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Supabase project URL; without it (and the key) the app runs as an in-memory demo. */
  readonly VITE_SUPABASE_URL?: string;
  /** The public "anon" key. Never the service-role key. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** Sub-path the app is served from at build time, e.g. "/belegbuch/". Default "/". */
  readonly VITE_BASE_PATH?: string;
}

/** The only errors the app's `Repo` throws, apart from 'network'. */
export type RepoErrorCode = 'forbidden' | 'invalid' | 'not_found';

interface ErrorLike {
  code?: unknown;
  status?: unknown;
  statusCode?: unknown;
  message?: unknown;
  name?: unknown;
}

const asText = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/**
 * Maps what Postgres, PostgREST, Storage or Auth report to the app's error codes.
 *  - our own functions raise SQLSTATE BB403 / BB404 / BB422 (see supabase/migrations/0001_schema.sql)
 *  - 42501 (no privilege / row level security) is 'forbidden'
 *  - classes 22 (bad value) and 23 (constraint violated) are 'invalid'
 *  - PGRST116 (exactly one row expected) is 'not_found'
 *  - Storage: NoSuchKey / HTTP or body status 404 is 'not_found'; AccessDenied / 401 / 403 / row level
 *    security is 'forbidden'
 * Everything else, including a failed fetch, becomes Error('network').
 */
export function errorCodeOf(e: unknown): RepoErrorCode | null {
  if (typeof e !== 'object' || e === null) return null;
  const err = e as ErrorLike;
  const code = asText(err.code);
  const status = asText(err.status);
  const statusCode = asText(err.statusCode);
  const message = asText(err.message);

  if (code === 'BB403' || code === '42501' || code === 'PGRST301' || code === 'PGRST303') return 'forbidden';
  if (code === 'BB404' || code === 'PGRST116') return 'not_found';
  if (code === 'BB422' || code.startsWith('22') || code.startsWith('23')) return 'invalid';

  if (code === 'NoSuchKey' || code === 'NoSuchBucket') return 'not_found';
  if (code === 'AccessDenied' || code === 'Unauthorized') return 'forbidden';
  if (statusCode === '404' || status === '404') return 'not_found';
  if (statusCode === '401' || statusCode === '403' || status === '401' || status === '403') return 'forbidden';

  if (/^(forbidden|not_found|invalid):/.test(message)) return message.split(':')[0] as RepoErrorCode;
  if (/row-level security|permission denied|not authorized|unauthorized|jwt/i.test(message)) return 'forbidden';
  if (/object not found|not found/i.test(message)) return 'not_found';
  return null;
}

export function mapError(e: unknown): Error {
  const code = errorCodeOf(e);
  return new Error(code ?? 'network', { cause: e });
}

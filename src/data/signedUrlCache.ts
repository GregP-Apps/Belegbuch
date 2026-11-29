export interface SignedUrlCache {
  /** The URL for `path`: from memory while it is younger than the lifetime, else signed anew. */
  get(path: string): Promise<string>;
  clear(): void;
}

export interface SignedUrlCacheOptions {
  /** How long a URL is reused. Keep it below the signed URL's own expiry. Default 50 s. */
  ttlMs?: number;
  now?: () => number;
}

/**
 * Memory cache of signed URLs per path, so that lists with thumbnails do not ask the server for
 * a new URL on every render. Concurrent requests for one path share one signing call; failures
 * are never cached.
 */
export function createSignedUrlCache(
  sign: (path: string) => Promise<string>,
  options: SignedUrlCacheOptions = {},
): SignedUrlCache {
  const ttlMs = options.ttlMs ?? 50_000;
  const now = options.now ?? (() => Date.now());
  const entries = new Map<string, { url: Promise<string>; expiresAt: number }>();

  return {
    get(path) {
      const hit = entries.get(path);
      if (hit && hit.expiresAt > now()) return hit.url;
      const url = sign(path);
      const entry = { url, expiresAt: now() + ttlMs };
      entries.set(path, entry);
      url.catch(() => { if (entries.get(path) === entry) entries.delete(path); });
      return url;
    },
    clear() { entries.clear(); },
  };
}

import { describe, expect, test, vi } from 'vitest';
import { createSignedUrlCache } from './signedUrlCache';

function setup(ttlMs?: number) {
  let t = 1_000;
  let n = 0;
  const sign = vi.fn(async (path: string) => `https://x/${path}?t=${++n}`);
  const cache = createSignedUrlCache(sign, { ttlMs, now: () => t });
  return { cache, sign, advance: (ms: number) => { t += ms; } };
}

describe('signed URL cache', () => {
  test('reuses a URL for 50 seconds, then signs again', async () => {
    const { cache, sign, advance } = setup();
    const first = await cache.get('receipts/a/1.jpg');
    advance(49_999);
    expect(await cache.get('receipts/a/1.jpg')).toBe(first);
    expect(sign).toHaveBeenCalledTimes(1);
    advance(1);
    const second = await cache.get('receipts/a/1.jpg');
    expect(second).not.toBe(first);
    expect(sign).toHaveBeenCalledTimes(2);
  });

  test('paths are cached separately', async () => {
    const { cache, sign } = setup();
    await cache.get('a');
    await cache.get('b');
    await cache.get('a');
    expect(sign.mock.calls.map((c) => c[0])).toEqual(['a', 'b']);
  });

  test('concurrent requests for one path share one signing call', async () => {
    const { cache, sign } = setup();
    const [a, b] = await Promise.all([cache.get('a'), cache.get('a')]);
    expect(a).toBe(b);
    expect(sign).toHaveBeenCalledTimes(1);
  });

  test('a failure is not cached', async () => {
    const sign = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue('https://ok');
    const cache = createSignedUrlCache(sign);
    await expect(cache.get('a')).rejects.toThrow('network');
    expect(await cache.get('a')).toBe('https://ok');
    expect(sign).toHaveBeenCalledTimes(2);
  });

  test('clear forgets everything', async () => {
    const { cache, sign } = setup();
    await cache.get('a');
    cache.clear();
    await cache.get('a');
    expect(sign).toHaveBeenCalledTimes(2);
  });
});

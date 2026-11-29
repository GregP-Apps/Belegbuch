import { describe, expect, test } from 'vitest';
import { runQueue } from './processQueue';

describe('runQueue', () => {
  test('verarbeitet nacheinander, nie zwei gleichzeitig', async () => {
    let running = 0;
    let maxRunning = 0;
    const order: number[] = [];
    await runQueue([1, 2, 3], async (n) => {
      running++;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((r) => setTimeout(r, 1));
      order.push(n);
      running--;
    }, {});
    expect(order).toEqual([1, 2, 3]);
    expect(maxRunning).toBe(1);
  });

  test('ein Fehler wird gemeldet und stoppt die übrigen nicht', async () => {
    const events: string[] = [];
    await runQueue(['a', 'b', 'c'], async (x) => { if (x === 'b') throw new Error('boom'); }, {
      onStart: (_, i) => events.push(`start${i}`),
      onDone: (_, i) => events.push(`done${i}`),
      onError: (_, i, e) => events.push(`error${i}:${(e as Error).message}`),
    });
    expect(events).toEqual(['start0', 'done0', 'start1', 'error1:boom', 'start2', 'done2']);
  });

  test('ein Abbruch verhindert weitere Elemente', async () => {
    const ctl = new AbortController();
    const seen: number[] = [];
    await runQueue([1, 2, 3], async (n) => { seen.push(n); if (n === 1) ctl.abort(); }, { signal: ctl.signal });
    expect(seen).toEqual([1]);
  });
});

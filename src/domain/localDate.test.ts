import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { localIsoDate } from './localDate';

describe('localIsoDate', () => {
  let tz: string | undefined;
  beforeEach(() => { tz = process.env.TZ; process.env.TZ = 'Europe/Vienna'; });
  afterEach(() => { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; });

  test('shortly after midnight in Vienna it is already the new day (UTC is still the day before)', () => {
    const justAfterMidnight = new Date('2026-11-27T23:30:00Z'); // 00:30 in Vienna
    expect(justAfterMidnight.toISOString().slice(0, 10)).toBe('2026-11-27');
    expect(localIsoDate(justAfterMidnight)).toBe('2026-11-28');
  });

  test('pads month and day', () => {
    expect(localIsoDate(new Date(2026, 0, 5, 12))).toBe('2026-01-05');
  });

  test('defaults to now', () => {
    const d = new Date();
    expect(localIsoDate()).toBe(localIsoDate(d));
  });
});

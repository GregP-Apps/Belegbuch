import { describe, expect, test } from 'vitest';
import { groupPages, planReceipts, type BatchSource } from './groupPages';

describe('groupPages', () => {
  test('ohne Markierung ist jede Seite ein eigener Beleg', () => {
    expect(groupPages([false, false, false])).toEqual([[1], [2], [3]]);
  });

  test('markierte Seiten gehören zum vorigen Beleg', () => {
    expect(groupPages([false, true, true, false])).toEqual([[1, 2, 3], [4]]);
    expect(groupPages([false, false, true, false])).toEqual([[1], [2, 3], [4]]);
  });

  test('die Markierung der ersten Seite wird ignoriert', () => {
    expect(groupPages([true, false])).toEqual([[1], [2]]);
  });

  test('leere Liste ergibt keine Belege', () => {
    expect(groupPages([])).toEqual([]);
  });
});

describe('planReceipts', () => {
  const pages = (flags: boolean[]) => flags.map((joinsPrevious, i) => ({ page: i + 1, joinsPrevious }));
  const sources: BatchSource[] = [
    { id: 'a', kind: 'image', pages: [] },
    { id: 'b', kind: 'pdf', pages: pages([false, false, true, false]) },
    { id: 'c', kind: 'pdf', pages: [] },
  ];

  test('ein Bild ein Beleg, PDF nach Markierung, unlesbare PDF als ein Beleg mit der Originaldatei', () => {
    let n = 0;
    const plan = planReceipts(sources, () => `key-${++n}`);
    expect(plan).toEqual([
      { key: 'key-1', sourceId: 'a', pages: [] },
      { key: 'key-2', sourceId: 'b', pages: [1] },
      { key: 'key-3', sourceId: 'b', pages: [2, 3] },
      { key: 'key-4', sourceId: 'b', pages: [4] },
      { key: 'key-5', sourceId: 'c', pages: [] },
    ]);
  });
});

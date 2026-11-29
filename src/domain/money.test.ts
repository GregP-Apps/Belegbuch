import { describe, expect, test } from 'vitest';
import { checkLine, formatCents, fromGross, fromNet, parseAmount, sumLines } from './money';
import type { Line } from './types';

describe('parseAmount', () => {
  test.each([
    ['1.234,56', 123456], ['1234.56', 123456], ['286,40 €', 28640],
    ['EUR 12,-', 1200], ['0,99', 99], ['1 234,56', 123456], ['12', 1200],
    ['1.234.567,89', 123456789], ['1 234 567,89', 123456789],
    ['1 234,56', 123456], ['€ 12,50', 1250], ['12,50€', 1250],
    ['12,50 eur', 1250], ['12,--', 1200], ['12.-', 1200], ['12,5', 1250],
    ['  7,05  ', 705], ['0', 0], ['0,00', 0], ['1.234', 123400], ['-5,20', -520],
  ])('parseAmount(%s)', (s, c) => expect(parseAmount(s)).toBe(c));

  test.each([
    '', '   ', 'abc', '12,345,67x', '€', 'EUR', '12,345', '1,2,3', '1.2.3', '12 34',
    '1.23.456,78', '12,3456', '1.234,5.6', ',50', '.5', '12abc', '--5', '1e5', 'NaN',
    '99999999999999999999',
  ])('parseAmount(%s) is null', (s) => expect(parseAmount(s)).toBeNull());
});

describe('formatCents', () => {
  test('de uses dot thousands and decimal comma', () => {
    expect(formatCents(123456, 'de')).toBe('1.234,56 €');
    expect(formatCents(123456789, 'de')).toBe('1.234.567,89 €');
  });
  test('ru uses non-breaking space thousands', () => {
    expect(formatCents(123456, 'ru')).toBe('1 234,56 €');
  });
  test('small and zero amounts', () => {
    expect(formatCents(0, 'de')).toBe('0,00 €');
    expect(formatCents(5, 'de')).toBe('0,05 €');
    expect(formatCents(99, 'ru')).toBe('0,99 €');
    expect(formatCents(100000, 'de')).toBe('1.000,00 €');
  });
  test('negative amounts keep the sign in front', () => {
    expect(formatCents(-123456, 'de')).toBe('-1.234,56 €');
    expect(formatCents(-5, 'ru')).toBe('-0,05 €');
  });
  test('output round-trips through parseAmount', () => {
    for (const c of [0, 5, 99, 123456, -520]) {
      for (const l of ['de', 'ru'] as const) expect(parseAmount(formatCents(c, l))).toBe(c);
    }
  });
});

describe('tax computation', () => {
  test('fromGross 286,40 at 20 %', () =>
    expect(fromGross(28640, 20)).toEqual({ netCents: 23867, taxCents: 4773, grossCents: 28640 }));
  test('fromGross at 0 %', () =>
    expect(fromGross(5000, 0)).toEqual({ netCents: 5000, taxCents: 0, grossCents: 5000 }));
  test('fromNet 100,00 at 13 %', () =>
    expect(fromNet(10000, 13)).toEqual({ netCents: 10000, taxCents: 1300, grossCents: 11300 }));
  test('fromNet rounds tax to whole cents', () =>
    expect(fromNet(333, 20)).toEqual({ netCents: 333, taxCents: 67, grossCents: 400 }));
  test('negative amounts round symmetrically', () => {
    expect(fromGross(-28640, 20)).toEqual({ netCents: -23867, taxCents: -4773, grossCents: -28640 });
  });
});

describe('checkLine', () => {
  const base = { taxRate: 20, categoryId: 'c' };
  test('tolerates 1 cent', () => {
    expect(checkLine({ ...base, netCents: 23866, taxCents: 4773, grossCents: 28640 }).ok).toBe(true);
    expect(checkLine({ ...base, netCents: 23867, taxCents: 4773, grossCents: 28640 })).toEqual({ ok: true, diffCents: 0 });
  });
  test('flags larger deviations', () => {
    expect(checkLine({ ...base, netCents: 23860, taxCents: 4773, grossCents: 28640 })).toEqual({ ok: false, diffCents: -7 });
    expect(checkLine({ ...base, netCents: 23870, taxCents: 4773, grossCents: 28640 })).toEqual({ ok: false, diffCents: 3 });
  });
});

describe('sumLines', () => {
  const mk = (n: number, t: number, g: number): Line => ({ netCents: n, taxRate: 20, taxCents: t, grossCents: g, categoryId: 'c' });
  test('sums each column', () =>
    expect(sumLines([mk(100, 20, 120), mk(50, 10, 60)])).toEqual({ netCents: 150, taxCents: 30, grossCents: 180 }));
  test('empty list is zero', () =>
    expect(sumLines([])).toEqual({ netCents: 0, taxCents: 0, grossCents: 0 }));
});

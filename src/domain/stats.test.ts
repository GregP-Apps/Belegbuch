import { describe, expect, it } from 'vitest';
import { computeStats } from './stats';
import type { Line, Receipt, Status } from './types';

const line = (netCents: number, taxRate: number, taxCents: number, grossCents: number, categoryId: string): Line => ({
  netCents, taxRate, taxCents, grossCents, categoryId,
});

function receipt(p: Partial<Receipt> & Pick<Receipt, 'id' | 'propertyId' | 'payerId' | 'paymentDate' | 'lines'>): Receipt {
  return {
    seqNo: 1, supplier: 'S', invoiceDate: p.paymentDate, invoiceNo: '', paymentMethod: '', note: '',
    status: 'checked', files: [], createdBy: 'u', createdAt: '', updatedBy: 'u', updatedAt: '',
    deletedAt: null, ...p,
  };
}

// Viktor / Landhaus: 1.200,00 gross, 20 %, Instandsetzung, 2025, checked
const viktor = receipt({
  id: 'r1', propertyId: 'land', payerId: 'viktor', paymentDate: '2025-03-10',
  lines: [line(100000, 20, 20000, 120000, 'instandsetzung')],
});
// Bernd / Landhaus: 240,00 gross, 20 %, Möbel, 2026, checked
const bernd = receipt({
  id: 'r2', propertyId: 'land', payerId: 'bernd', paymentDate: '2026-02-05',
  lines: [line(20000, 20, 4000, 24000, 'moebel')],
});
// Anna / Stadtwohnung: 100,00 Möbel (10 %) + 50,00 Einrichtung (13 %), 2026, unchecked
const anna = receipt({
  id: 'r3', propertyId: 'stadt', payerId: 'anna', paymentDate: '2026-06-20', status: 'unchecked',
  lines: [line(9091, 10, 909, 10000, 'moebel'), line(4425, 13, 575, 5000, 'einrichtung')],
});
const all3 = [viktor, bernd, anna];
const gross = { basis: 'gross', onlyChecked: false } as const;

describe('computeStats', () => {
  it('sums gross over all receipts', () => {
    const s = computeStats(all3, gross);
    expect(s.all.total).toBe(159000);
    expect(s.receiptCount).toBe(3);
    expect(s.uncheckedCount).toBe(1);
    expect(s.all.byPayer).toEqual({ viktor: 120000, bernd: 24000, anna: 15000 });
    expect(s.all.byCategory).toEqual({ instandsetzung: 120000, moebel: 34000, einrichtung: 5000 });
    expect(s.all.byYear).toEqual({ '2025': 120000, '2026': 39000 });
  });

  it('breaks down per property', () => {
    const s = computeStats(all3, gross);
    const l = s.byProperty['land'];
    expect(l.total).toBe(144000);
    expect(l.byPayer).toEqual({ viktor: 120000, bernd: 24000 });
    expect(l.byCategory).toEqual({ instandsetzung: 120000, moebel: 24000 });
    expect(l.byYear).toEqual({ '2025': 120000, '2026': 24000 });
    expect(s.byProperty['stadt'].total).toBe(15000);
    expect(s.byProperty['stadt'].byCategory).toEqual({ moebel: 10000, einrichtung: 5000 });
  });

  it('onlyChecked drops unchecked receipts but still counts them', () => {
    const s = computeStats(all3, { basis: 'gross', onlyChecked: true });
    expect(s.all.total).toBe(144000);
    expect(s.receiptCount).toBe(2);
    expect(s.uncheckedCount).toBe(1);
    expect(s.byProperty['stadt']).toBeUndefined();
    expect(s.all.byPayer['anna']).toBeUndefined();
  });

  it('net basis sums net amounts', () => {
    const s = computeStats(all3, { basis: 'net', onlyChecked: false });
    expect(s.all.total).toBe(100000 + 20000 + 9091 + 4425);
    expect(s.all.byCategory).toEqual({ instandsetzung: 100000, moebel: 29091, einrichtung: 4425 });
  });

  it('filters by inclusive paymentDate range', () => {
    const s = computeStats(all3, { ...gross, from: '2026-02-05', to: '2026-06-19' });
    expect(s.all.total).toBe(24000);
    expect(s.receiptCount).toBe(1);
    expect(s.uncheckedCount).toBe(0); // Anna is outside the range
    expect(computeStats(all3, { ...gross, to: '2025-12-31' }).all.total).toBe(120000);
    expect(computeStats(all3, { ...gross, from: '2026-06-20' }).all.total).toBe(15000);
  });

  it('ignores drafts and deleted receipts everywhere', () => {
    const draft = receipt({ ...bernd, id: 'd', status: 'draft' as Status });
    const deleted = receipt({ ...bernd, id: 'x', deletedAt: '2026-07-01T00:00:00Z' });
    const s = computeStats([...all3, draft, deleted], gross);
    expect(s.all.total).toBe(159000);
    expect(s.receiptCount).toBe(3);
    expect(s.uncheckedCount).toBe(1);
  });

  it('returns empty totals for no receipts', () => {
    const s = computeStats([], gross);
    expect(s).toEqual({
      all: { total: 0, byPayer: {}, byCategory: {}, byYear: {} },
      byProperty: {}, uncheckedCount: 0, receiptCount: 0,
    });
  });

  it.each([
    ['gross', false], ['net', false], ['gross', true], ['net', true],
  ] as const)('invariants hold (basis %s, onlyChecked %s)', (basis, onlyChecked) => {
    const s = computeStats(all3, { basis, onlyChecked });
    const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
    for (const t of [s.all, ...Object.values(s.byProperty)]) {
      expect(sum(t.byPayer)).toBe(t.total);
      expect(sum(t.byCategory)).toBe(t.total);
      expect(sum(t.byYear)).toBe(t.total);
    }
    expect(Object.values(s.byProperty).reduce((a, t) => a + t.total, 0)).toBe(s.all.total);
  });
});

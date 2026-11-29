import { describe, expect, test } from 'vitest';
import { possibleDuplicate, suggestFromHistory } from './duplicates';
import type { Line, Receipt } from './types';

const line = (grossCents: number, categoryId = 'cat-1', taxRate = 20): Line => ({
  netCents: Math.round(grossCents / (1 + taxRate / 100)),
  taxRate, taxCents: 0, grossCents, categoryId,
});

function receipt(over: Partial<Receipt> = {}): Receipt {
  return {
    id: 'r1', seqNo: 1, supplier: 'Baumarkt Kramer GmbH', invoiceDate: '2026-04-03', invoiceNo: '',
    propertyId: 'p', payerId: 'x', paymentDate: '2026-04-03', paymentMethod: 'cash', note: '',
    status: 'unchecked', lines: [line(3488)], files: [],
    createdBy: 'u', createdAt: '2026-04-03T10:00:00Z', updatedBy: 'u', updatedAt: '2026-04-03T10:00:00Z',
    deletedAt: null, ...over,
  };
}
const cand = { supplier: 'baumarkt  kramer gmbh.', invoiceDate: '2026-04-03', grossCents: 3488 };

describe('possibleDuplicate', () => {
  test('gleicher Lieferant (andere Schreibweise), Datum, Brutto → Treffer', () => {
    const r = receipt();
    expect(possibleDuplicate(cand, [receipt({ id: 'other', supplier: 'Anderer' }), r])).toBe(r);
  });
  test('Brutto ist die Summe aller Zeilen', () => {
    const r = receipt({ lines: [line(1000), line(2488, 'cat-2', 10)] });
    expect(possibleDuplicate(cand, [r])).toBe(r);
  });
  test('Entwürfe zählen als vorhanden', () => {
    const r = receipt({ status: 'draft' });
    expect(possibleDuplicate(cand, [r])).toBe(r);
  });
  test('possibleDuplicate ignoriert gelöschte Belege', () =>
    expect(possibleDuplicate(cand, [receipt({ deletedAt: '2026-05-01T00:00:00Z' })])).toBeNull());
  test('anderes Datum oder anderer Betrag → kein Treffer', () => {
    expect(possibleDuplicate({ ...cand, invoiceDate: '2026-04-04' }, [receipt()])).toBeNull();
    expect(possibleDuplicate({ ...cand, grossCents: 3489 }, [receipt()])).toBeNull();
  });
  test('leerer Lieferant trifft nie', () =>
    expect(possibleDuplicate({ ...cand, supplier: ' . ' }, [receipt({ supplier: '' })])).toBeNull());
});

describe('suggestFromHistory', () => {
  const a = receipt({ id: 'a', invoiceDate: '2026-02-01', lines: [line(100, 'cat-old', 10)] });
  const b = receipt({ id: 'b', invoiceDate: '2026-03-01', lines: [line(100, 'cat-new', 13), line(50, 'cat-x', 20)] });
  test('jüngster Beleg desselben Lieferanten, erste Zeile', () =>
    expect(suggestFromHistory('BAUMARKT KRAMER GMBH', [a, b])).toEqual({ categoryId: 'cat-new', taxRate: 13 }));
  test('bei gleichem Rechnungsdatum entscheidet createdAt', () => {
    const c = receipt({ id: 'c', invoiceDate: '2026-03-01', createdAt: '2026-05-01T00:00:00Z', lines: [line(1, 'cat-c', 0)] });
    expect(suggestFromHistory('Baumarkt Kramer GmbH', [b, c])).toEqual({ categoryId: 'cat-c', taxRate: 0 });
  });
  test('Entwürfe und gelöschte Belege zählen nicht', () => {
    const draft = receipt({ id: 'd', invoiceDate: '2026-06-01', status: 'draft' });
    const del = receipt({ id: 'e', invoiceDate: '2026-07-01', deletedAt: '2026-07-02T00:00:00Z' });
    expect(suggestFromHistory('Baumarkt Kramer GmbH', [a, draft, del])).toEqual({ categoryId: 'cat-old', taxRate: 10 });
  });
  test('anderer Lieferant, leerer Verlauf oder Beleg ohne Zeilen → null', () => {
    expect(suggestFromHistory('Nobody', [a, b])).toBeNull();
    expect(suggestFromHistory('Baumarkt Kramer GmbH', [])).toBeNull();
    expect(suggestFromHistory('Baumarkt Kramer GmbH', [receipt({ lines: [] })])).toBeNull();
    expect(suggestFromHistory('  ', [receipt({ supplier: '' })])).toBeNull();
  });
});

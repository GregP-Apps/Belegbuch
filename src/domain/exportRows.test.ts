import { describe, expect, test } from 'vitest';
import type { Category, FileRef, Payer, Property, Receipt } from './types';
import { buildExportRows, exportFileName } from './exportRows';

const payers: Payer[] = [{ id: 'pa1', name: 'Anna', active: true }];
const properties: Property[] = [{ id: 'pr1', name: 'Stadtwohnung', address: '', active: true }];
const categories: Category[] = [
  { id: 'c1', nameDe: 'Instandhaltung', nameRu: 'Текущий ремонт', bookingClass: '4200', active: true, sort: 1 },
  { id: 'c2', nameDe: 'Möbel', nameRu: 'Мебель', bookingClass: '0750', active: true, sort: 2 },
];
const f = (id: string, name: string, mime = 'image/jpeg'): FileRef => ({ id, path: `p/${id}`, mime, name });

function receipt(o: Partial<Receipt>): Receipt {
  return {
    id: 'r1', seqNo: 42, supplier: 'Hornbach', invoiceDate: '2026-11-10', invoiceNo: 'RE-1',
    propertyId: 'pr1', payerId: 'pa1', paymentDate: '2026-11-14', paymentMethod: 'card', note: 'Fliesen',
    status: 'unchecked',
    lines: [{ netCents: 23867, taxRate: 20, taxCents: 4773, grossCents: 28640, categoryId: 'c1' }],
    files: [], createdBy: 'u', createdAt: '', updatedBy: 'u', updatedAt: '', deletedAt: null, ...o,
  };
}
const ctx = (lang: 'de' | 'ru' = 'de') => ({ payers, properties, categories, lang });

describe('buildExportRows', () => {
  test('a receipt with two lines gives two rows with the same seqNo', () => {
    const r = receipt({
      lines: [
        { netCents: 1000, taxRate: 20, taxCents: 200, grossCents: 1200, categoryId: 'c1' },
        { netCents: 500, taxRate: 10, taxCents: 50, grossCents: 550, categoryId: 'c2' },
      ],
    });
    const rows = buildExportRows([r], ctx());
    expect(rows).toHaveLength(2);
    expect(rows.map((x) => x.seqNo)).toEqual([42, 42]);
    expect(rows.map((x) => x.grossCents)).toEqual([1200, 550]);
    expect(rows.map((x) => x.taxRate)).toEqual([20, 10]);
  });

  test('bookingClass comes from the category, names from the lookups', () => {
    const [row] = buildExportRows([receipt({})], ctx());
    expect(row).toMatchObject({
      bookingClass: '4200', category: 'Instandhaltung', property: 'Stadtwohnung', payer: 'Anna',
      supplier: 'Hornbach', invoiceNo: 'RE-1', paymentDate: '2026-11-14', invoiceDate: '2026-11-10',
      note: 'Fliesen', netCents: 23867, taxCents: 4773, grossCents: 28640,
    });
  });

  test('category name in Russian for lang ru, status and payment method translated', () => {
    const [de] = buildExportRows([receipt({ status: 'checked' })], ctx('de'));
    const [ru] = buildExportRows([receipt({ status: 'checked' })], ctx('ru'));
    expect(de.category).toBe('Instandhaltung');
    expect(ru.category).toBe('Текущий ремонт');
    expect(de.status).toBe('geprüft');
    expect(de.paymentMethod).toBe('Karte');
    expect(ru.status).not.toBe('geprüft');
    expect(ru.paymentMethod).not.toBe('Karte');
  });

  test('sorted by paymentDate ascending, then seqNo ascending', () => {
    const rows = buildExportRows([
      receipt({ id: 'a', seqNo: 3, paymentDate: '2026-11-14' }),
      receipt({ id: 'b', seqNo: 2, paymentDate: '2026-11-14' }),
      receipt({ id: 'c', seqNo: 9, paymentDate: '2026-01-02' }),
    ], ctx());
    expect(rows.map((x) => x.seqNo)).toEqual([9, 2, 3]);
  });

  test('drafts and deleted receipts are left out', () => {
    const rows = buildExportRows([
      receipt({ id: 'a', seqNo: 1, status: 'draft' }),
      receipt({ id: 'b', seqNo: 2, deletedAt: '2026-11-15T00:00:00Z' }),
      receipt({ id: 'c', seqNo: 3 }),
    ], ctx());
    expect(rows.map((x) => x.seqNo)).toEqual([3]);
  });

  test('fileNames joined with "; " and equal to exportFileName; no files gives empty string', () => {
    const files = [f('1', 'scan.JPG'), f('2', 'rechnung.pdf', 'application/pdf')];
    const r = receipt({ files });
    const [row] = buildExportRows([r], ctx());
    expect(row.fileNames).toBe('0042_2026-11-14_Hornbach_1.jpg; 0042_2026-11-14_Hornbach_2.pdf');
    expect(row.fileNames).toBe(files.map((x, i) => exportFileName(r, x, i + 1)).join('; '));
    expect(buildExportRows([receipt({})], ctx())[0].fileNames).toBe('');
  });

  test('skipFileIds leaves unavailable files out of fileNames but keeps the numbering', () => {
    const r = receipt({ files: [f('1', 'a.jpg'), f('2', 'b.jpg')] });
    const [row] = buildExportRows([r], { ...ctx(), skipFileIds: new Set(['1']) });
    expect(row.fileNames).toBe('0042_2026-11-14_Hornbach_2.jpg');
  });
});

describe('exportFileName', () => {
  const r = (supplier: string, o: Partial<Receipt> = {}) => receipt({ supplier, ...o });
  test('example from the spec', () => {
    expect(exportFileName(r('Hornbach'), f('1', 'x.jpg'), 1)).toBe('0042_2026-11-14_Hornbach_1.jpg');
  });
  test('umlauts and special characters', () => {
    expect(exportFileName(r('Müller & Söhne'), f('1', 'x.png'), 2)).toBe('0042_2026-11-14_Mueller_Soehne_2.png');
    expect(exportFileName(r('ÄÖÜ Straße'), f('1', 'x.png'), 1)).toBe('0042_2026-11-14_AeOeUe_Strasse_1.png');
  });
  test('Cyrillic is transliterated', () => {
    expect(exportFileName(r('Магазин Ёлка'), f('1', 'x.pdf'), 1)).toBe('0042_2026-11-14_Magazin_Yolka_1.pdf');
  });
  test('trimmed, collapsed, limited to 40 characters, fallback Beleg', () => {
    expect(exportFileName(r('  --Obi!!  '), f('1', 'x.pdf'), 1)).toBe('0042_2026-11-14_Obi_1.pdf');
    const long = exportFileName(r('A'.repeat(80)), f('1', 'x.pdf'), 1);
    expect(long).toBe(`0042_2026-11-14_${'A'.repeat(40)}_1.pdf`);
    expect(exportFileName(r('???'), f('1', 'x.pdf'), 1)).toBe('0042_2026-11-14_Beleg_1.pdf');
    expect(exportFileName(r(''), f('1', 'x.pdf'), 1)).toBe('0042_2026-11-14_Beleg_1.pdf');
  });
  test('seqNo padded to 4 digits, larger numbers kept', () => {
    expect(exportFileName(r('X', { seqNo: 7 }), f('1', 'x.jpg'), 1)).toMatch(/^0007_/);
    expect(exportFileName(r('X', { seqNo: 12345 }), f('1', 'x.jpg'), 1)).toMatch(/^12345_/);
  });
  test('extension from name, else from mime, lower-case, only safe characters', () => {
    expect(exportFileName(r('X'), f('1', 'FOTO.JPEG'), 1)).toMatch(/\.jpg$/);
    expect(exportFileName(r('X'), f('1', 'blob', 'image/png'), 1)).toMatch(/\.png$/);
    expect(exportFileName(r('X'), f('1', 'blob', 'application/pdf'), 1)).toMatch(/\.pdf$/);
    expect(exportFileName(r('X'), f('1', 'blob', 'image/jpeg'), 1)).toMatch(/\.jpg$/);
    expect(exportFileName(r('Ünï/cödé*'), f('1', 'x.pdf'), 1)).toMatch(/^[A-Za-z0-9_\-.]+$/);
  });
  test('same supplier and date never collide (seqNo + index)', () => {
    const a = receipt({ id: 'a', seqNo: 1, files: [f('1', 'x.jpg'), f('2', 'y.jpg')] });
    const b = receipt({ id: 'b', seqNo: 2, files: [f('3', 'x.jpg')] });
    const names = [a, b].flatMap((x) => x.files.map((fl, i) => exportFileName(x, fl, i + 1)));
    expect(new Set(names).size).toBe(3);
  });
});

import ExcelJS from 'exceljs';
import { beforeEach, describe, expect, test } from 'vitest';
import { buildExportRows } from '../domain/exportRows';
import { computeStats } from '../domain/stats';
import type { Category, Lang, Payer, Property, Receipt } from '../domain/types';
import { initI18n } from '../i18n';
import { buildWorkbook } from './workbook';

const payers: Payer[] = [{ id: 'pa1', name: 'Anna', active: true }, { id: 'pa2', name: 'Viktor', active: true }];
const properties: Property[] = [{ id: 'pr1', name: 'Stadtwohnung', address: '', active: true }];
const categories: Category[] = [
  { id: 'c1', nameDe: 'Instandhaltung', nameRu: 'Текущий ремонт', bookingClass: '4200', active: true, sort: 1 },
  { id: 'c2', nameDe: 'Möbel', nameRu: 'Мебель', bookingClass: '0750', active: true, sort: 2 },
];

function receipt(o: Partial<Receipt>): Receipt {
  return {
    id: 'r1', seqNo: 1, supplier: 'Hornbach', invoiceDate: '2026-11-10', invoiceNo: 'RE-1',
    propertyId: 'pr1', payerId: 'pa1', paymentDate: '2026-11-14', paymentMethod: 'card', note: '',
    status: 'unchecked',
    lines: [{ netCents: 23867, taxRate: 20, taxCents: 4773, grossCents: 28640, categoryId: 'c1' }],
    files: [], createdBy: 'u', createdAt: '', updatedBy: 'u', updatedAt: '', deletedAt: null, ...o,
  };
}
const receipts: Receipt[] = [
  receipt({}),
  receipt({
    id: 'r2', seqNo: 2, payerId: 'pa2', paymentDate: '2027-01-05', paymentMethod: 'cash',
    lines: [
      { netCents: 1666, taxRate: 20, taxCents: 333, grossCents: 1999, categoryId: 'c2' },
      { netCents: 1000, taxRate: 10, taxCents: 100, grossCents: 1100, categoryId: 'c1' },
    ],
  }),
];

const blobBytes = (b: Blob) => new Promise<ArrayBuffer>((res, rej) => {
  const fr = new FileReader();
  fr.onload = () => res(fr.result as ArrayBuffer);
  fr.onerror = () => rej(fr.error);
  fr.readAsArrayBuffer(b);
});

async function build(lang: Lang, opts?: Parameters<typeof buildWorkbook>[4]) {
  initI18n(lang);
  const ctx = { payers, properties, categories, lang };
  const rows = buildExportRows(receipts, ctx);
  const stats = computeStats(receipts, { basis: 'gross', onlyChecked: false });
  const netStats = computeStats(receipts, { basis: 'net', onlyChecked: false });
  const blob = await buildWorkbook(rows, stats, ctx, lang, { netStats, ...opts });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await blobBytes(blob));
  return { wb, stats, netStats };
}

beforeEach(() => initI18n('de'));

describe('buildWorkbook', () => {
  test('sheet names and header row in German, bold and frozen', async () => {
    const { wb } = await build('de');
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Belege', 'Summen']);
    const ws = wb.getWorksheet('Belege')!;
    expect((ws.getRow(1).values as unknown[]).slice(1)).toEqual([
      'Nr.', 'Zahlungsdatum', 'Rechnungsdatum', 'Lieferant', 'Rechnungsnummer', 'Liegenschaft', 'Bezahlt von',
      'Kategorie', 'Buchungsklasse', 'Netto', 'Steuersatz %', 'Steuer', 'Brutto', 'Zahlungsart', 'Status', 'Notiz', 'Dateien',
    ]);
    expect(ws.getRow(1).font?.bold).toBe(true);
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
  });

  test('headers and sheet names in Russian', async () => {
    const { wb } = await build('ru');
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Чеки', 'Итоги']);
    const ws = wb.getWorksheet('Чеки')!;
    expect(ws.getCell('A1').value).toBe('№');
    expect(ws.getCell('M1').value).toBe('Брутто');
    expect(ws.getCell('H2').value).toBe('Текущий ремонт');
  });

  test('gross cell is the number 286.4, other amounts exact to the cent', async () => {
    const { wb } = await build('de');
    const ws = wb.getWorksheet('Belege')!;
    expect(ws.getCell('M2').value).toBe(286.4);
    expect(ws.getCell('J2').value).toBe(238.67);
    expect(ws.getCell('L2').value).toBe(47.73);
    expect(ws.getCell('M3').value).toBe(19.99);
    expect(ws.getCell('M2').numFmt).toBe('#,##0.00');
    expect(ws.getCell('K2').value).toBe(20);
    expect(typeof ws.getCell('K2').value).toBe('number');
  });

  test('dates are real date cells formatted dd.mm.yyyy', async () => {
    const { wb } = await build('de');
    const c = wb.getWorksheet('Belege')!.getCell('B2');
    expect(c.value).toBeInstanceOf(Date);
    expect((c.value as Date).toISOString().slice(0, 10)).toBe('2026-11-14');
    expect(c.numFmt).toBe('dd.mm.yyyy');
    expect(wb.getWorksheet('Belege')!.getCell('C2').numFmt).toBe('dd.mm.yyyy');
  });

  test('one row per line, translated status and method, text columns', async () => {
    const { wb } = await build('de');
    const ws = wb.getWorksheet('Belege')!;
    expect(ws.getCell('A3').value).toBe(2);
    expect(ws.getCell('A4').value).toBe(2);
    expect(ws.getCell('N3').value).toBe('Bar');
    expect(ws.getCell('O2').value).toBe('ungeprüft');
    expect(ws.getCell('I2').value).toBe('4200');
  });

  test('totals row sums net, tax and gross with formulas and matching cached values', async () => {
    const { wb, stats } = await build('de');
    const ws = wb.getWorksheet('Belege')!;
    const total = ws.getRow(5);
    expect(total.getCell(1).value).toBe('Summe');
    expect(total.font?.bold).toBe(true);
    const gross = total.getCell(13).value as { formula: string; result: number };
    expect(gross.formula).toBe('SUM(M2:M4)');
    expect(gross.result).toBeCloseTo(stats.all.total / 100, 10);
    expect(gross.result).toBe(317.39);
    const sumOfCells = [2, 3, 4].reduce((s, r) => s + (ws.getCell(`M${r}`).value as number), 0);
    expect(gross.result).toBeCloseTo(sumOfCells, 8);
    expect((total.getCell(10).value as { formula: string }).formula).toBe('SUM(J2:J4)');
    expect((total.getCell(12).value as { result: number }).result).toBe(52.06);
    expect((total.getCell(10).value as { result: number }).result).toBe(265.33);
    expect(total.getCell(13).numFmt).toBe('#,##0.00');
  });

  test('sum of the gross column equals stats.all.total', async () => {
    const { wb, stats } = await build('de');
    const ws = wb.getWorksheet('Belege')!;
    let sum = 0;
    ws.eachRow((row, n) => { if (n > 1 && n < 5) sum += row.getCell(13).value as number; });
    expect(Math.round(sum * 100)).toBe(stats.all.total);
  });

  test('summary sheet: per property, payer, category (with booking class) and year, gross and net', async () => {
    const { wb } = await build('de');
    const ws = wb.getWorksheet('Summen')!;
    const rows: unknown[][] = [];
    ws.eachRow((r) => rows.push((r.values as unknown[]).slice(1)));
    const find = (...cells: unknown[]) => rows.find((r) => cells.every((c, i) => r[i] === c));
    expect(find('Gesamt')).toEqual(['Gesamt', 317.39, 265.33]);
    expect(find('Stadtwohnung', 'Anna')).toEqual(['Stadtwohnung', 'Anna', 286.4, 238.67]);
    expect(find('Stadtwohnung', 'Viktor')).toEqual(['Stadtwohnung', 'Viktor', 30.99, 26.66]);
    expect(find('Instandhaltung', '4200')).toEqual(['Instandhaltung', '4200', 297.4, 248.67]);
    expect(find('Möbel', '0750')).toEqual(['Möbel', '0750', 19.99, 16.66]);
    expect(find('2026')).toEqual(['2026', 286.4, 238.67]);
    expect(find('2027')).toEqual(['2027', 30.99, 26.66]);
    const text = JSON.stringify(rows).toLowerCase();
    expect(text).not.toMatch(/schuld|saldo|ausgleich/);
  });

  test('no Hinweise sheet without warnings; with warnings a third sheet lists the receipts', async () => {
    const { wb: plain } = await build('de');
    expect(plain.getWorksheet('Hinweise')).toBeUndefined();
    const { wb } = await build('de', { missingFiles: [{ seqNo: 2, supplier: 'Hornbach', fileNames: ['0002_2027-01-05_Hornbach_1.jpg'] }] });
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Belege', 'Summen', 'Hinweise']);
    const rows: unknown[][] = [];
    wb.getWorksheet('Hinweise')!.eachRow((r) => rows.push((r.values as unknown[]).slice(1)));
    expect(rows.at(-1)).toEqual([2, 'Hornbach', '0002_2027-01-05_Hornbach_1.jpg']);
  });

  test('Hinweise sheet name in Russian', async () => {
    const { wb } = await build('ru', { missingFiles: [{ seqNo: 2, supplier: 'X', fileNames: ['a.jpg'] }] });
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Чеки', 'Итоги', 'Примечания']);
  });
});

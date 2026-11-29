import JSZip from 'jszip';
import { describe, expect, test, vi } from 'vitest';
import { createMemoryRepo } from '../data/memoryRepo';
import { buildExportRows } from '../domain/exportRows';
import type { Receipt, ReceiptInput } from '../domain/types';
import { buildZip, collectFiles, exportBaseName } from './zip';

const input = (o: Partial<ReceiptInput> = {}): ReceiptInput => ({
  supplier: 'Hornbach', invoiceDate: '2026-11-14', invoiceNo: '', propertyId: 'prop-stadt', payerId: 'payer-anna',
  paymentDate: '2026-11-14', paymentMethod: 'card', note: '', status: 'unchecked',
  lines: [{ netCents: 1000, taxRate: 20, taxCents: 200, grossCents: 1200, categoryId: 'cat-4' }], ...o,
});
const file = (name: string, type: string, body: string) => new File([body], name, { type });

const bytes = (b: Blob) => new Promise<ArrayBuffer>((res, rej) => {
  const fr = new FileReader();
  fr.onload = () => res(fr.result as ArrayBuffer);
  fr.onerror = () => rej(fr.error);
  fr.readAsArrayBuffer(b);
});

async function seed() {
  const repo = createMemoryRepo();
  const a = await repo.createReceipt(input(), [file('a.jpg', 'image/jpeg', 'AAA'), file('b.pdf', 'application/pdf', 'BBB')], 'k1');
  const b = await repo.createReceipt(input(), [file('c.JPG', 'image/jpeg', 'CCC')], 'k2');
  return { repo, receipts: [a, b] };
}

describe('collectFiles', () => {
  test('fetches every file once, one at a time, with progress', async () => {
    const { repo, receipts } = await seed();
    let running = 0; let maxRunning = 0;
    const orig = repo.fileBlob.bind(repo);
    const spy = vi.spyOn(repo, 'fileBlob').mockImplementation(async (p) => {
      running++; maxRunning = Math.max(maxRunning, running);
      await Promise.resolve();
      const r = await orig(p);
      running--;
      return r;
    });
    const progress: [number, number][] = [];
    const { files, missing } = await collectFiles(repo, receipts, (d, t) => progress.push([d, t]));
    expect(spy).toHaveBeenCalledTimes(3);
    expect(maxRunning).toBe(1);
    expect(progress).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
    expect(missing).toEqual([]);
    expect(files.map((f) => f.name)).toEqual([
      '0001_2026-11-14_Hornbach_1.jpg', '0001_2026-11-14_Hornbach_2.pdf', '0002_2026-11-14_Hornbach_1.jpg',
    ]);
  });

  test('a file that cannot be fetched is reported, the others continue', async () => {
    const { repo, receipts } = await seed();
    const orig = repo.fileBlob.bind(repo);
    vi.spyOn(repo, 'fileBlob').mockImplementation(async (p) => {
      if (p === receipts[0].files[1].path) throw new Error('network');
      return orig(p);
    });
    const { files, missing } = await collectFiles(repo, receipts, () => {});
    expect(files).toHaveLength(2);
    expect(missing).toEqual([{ seqNo: 1, supplier: 'Hornbach', fileNames: ['0001_2026-11-14_Hornbach_2.pdf'], fileIds: [receipts[0].files[1].id] }]);
  });
});

describe('buildZip', () => {
  test('contains the workbook at top level and every file once under belege/', async () => {
    const { repo, receipts } = await seed();
    const { files } = await collectFiles(repo, receipts, () => {});
    const zip = await JSZip.loadAsync(await bytes(await buildZip(new Blob(['XLSX']), files, 'Belegbuch_2026-11-01_2026-11-30.xlsx')));
    expect(Object.keys(zip.files).filter((n) => !zip.files[n].dir).sort()).toEqual([
      'Belegbuch_2026-11-01_2026-11-30.xlsx',
      'belege/0001_2026-11-14_Hornbach_1.jpg',
      'belege/0001_2026-11-14_Hornbach_2.pdf',
      'belege/0002_2026-11-14_Hornbach_1.jpg',
    ]);
    expect(await zip.file('belege/0001_2026-11-14_Hornbach_2.pdf')!.async('string')).toBe('BBB');
  });

  test('two receipts of the same supplier and date do not collide; names equal the fileNames column', async () => {
    const { repo, receipts } = await seed();
    const { files } = await collectFiles(repo, receipts, () => {});
    const names = files.map((f) => f.name);
    expect(new Set(names).size).toBe(names.length);
    const rows = buildExportRows(receipts as Receipt[], { payers: await repo.listPayers(), properties: await repo.listProperties(), categories: await repo.listCategories(), lang: 'de' });
    const listed = rows.map((r) => r.fileNames).filter(Boolean).join('; ').split('; ');
    expect(listed.sort()).toEqual([...names].sort());
  });
});

describe('exportBaseName', () => {
  test('uses the filter range, else the first payment date and the export date', () => {
    expect(exportBaseName({ from: '2026-01-01', to: '2026-12-31' }, ['2026-03-01'], '2027-02-02')).toBe('Belegbuch_2026-01-01_2026-12-31');
    expect(exportBaseName({}, ['2026-05-01', '2026-03-01'], '2027-02-02')).toBe('Belegbuch_2026-03-01_2027-02-02');
    expect(exportBaseName({ from: '2026-01-01' }, [], '2027-02-02')).toBe('Belegbuch_2026-01-01_2027-02-02');
    expect(exportBaseName({}, [], '2027-02-02')).toBe('Belegbuch_2027-02-02_2027-02-02');
  });
});

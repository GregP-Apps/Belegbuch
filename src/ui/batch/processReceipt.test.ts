import { describe, expect, test, vi } from 'vitest';
import { createMemoryRepo } from '../../data/memoryRepo';
import { newUuid } from '../../data/uuid';
import type { Extracted } from '../../domain/extract';

vi.mock('../../ocr/recognize', () => ({ recognize: vi.fn(async (x: { text: string }) => x.text) }));
vi.mock('../../ocr/splitPdf', () => ({ splitPdf: vi.fn() }));

import { draftInput, draftLines, processReceipt } from './processReceipt';

const RATES = [20, 13, 10, 0];
const found: Extracted = {
  supplier: 'Baumarkt Huber', invoiceDate: '2026-03-14', invoiceNo: 'R-1',
  lines: [{ taxRate: 20, netCents: 23867, taxCents: 4773, grossCents: 28640 }], grossTotalCents: 28640,
};

describe('draftInput', () => {
  test('ohne Erkennung bleibt ein leerer Entwurf', () => {
    const d = draftInput(null, RATES);
    expect(d).toMatchObject({ status: 'draft', supplier: '', invoiceDate: '', paymentDate: '', propertyId: '', payerId: '', lines: [] });
  });

  test('erkannte Werte werden übernommen, Zahlungsdatum folgt dem Rechnungsdatum, Kategorie bleibt offen', () => {
    const d = draftInput(found, RATES);
    expect(d).toMatchObject({ supplier: 'Baumarkt Huber', invoiceDate: '2026-03-14', paymentDate: '2026-03-14', invoiceNo: 'R-1' });
    expect(d.lines).toEqual([{ netCents: 23867, taxRate: 20, taxCents: 4773, grossCents: 28640, categoryId: '' }]);
  });
});

describe('draftLines', () => {
  test('nur Gesamtsumme: eine Zeile mit 20 %', () => {
    const lines = draftLines({ ...found, lines: [] }, RATES);
    expect(lines).toEqual([{ netCents: 23867, taxRate: 20, taxCents: 4773, grossCents: 28640, categoryId: '' }]);
  });

  test('unbekannter Steuersatz und fehlender Brutto-Betrag werden ausgelassen', () => {
    const lines = draftLines({
      ...found, grossTotalCents: null,
      lines: [{ taxRate: 7, netCents: 1, taxCents: 1, grossCents: 2 }, { taxRate: 10, netCents: null, taxCents: null, grossCents: null }],
    }, RATES);
    expect(lines).toEqual([]);
  });
});

describe('processReceipt keeps the original PDF', () => {
  const RECEIPT_TEXT = 'Baumarkt Huber\nRechnungsdatum 14.03.2026\nSumme 286,40 EUR';
  const jpeg = () => new Blob(['jpeg'], { type: 'image/jpeg' });
  const pdfFile = () => new File(['%PDF-original'], 'scan.pdf', { type: 'application/pdf' });
  const pages = (n: number) => Array.from({ length: n }, (_, i) => ({ page: i + 1, text: RECEIPT_TEXT, image: jpeg() }));
  const cacheOf = (n: number) => ({ get: async () => pages(n), clear() {} });

  async function run(pageNumbers: number[], total: number) {
    const repo = createMemoryRepo();
    const file = pdfFile();
    const { receipt } = await processReceipt(
      { key: newUuid(), sourceId: 's', pages: pageNumbers }, { id: 's', file, kind: 'pdf' },
      { repo, rates: RATES, today: '2026-11-28', pdfCache: cacheOf(total) });
    return { repo, file, receipt };
  }

  test('a whole PDF: rendered page images first, then the original PDF unchanged', async () => {
    const { repo, receipt } = await run([1, 2], 2);
    expect(receipt.files.map((f) => f.mime)).toEqual(['image/jpeg', 'image/jpeg', 'application/pdf']);
    expect(receipt.files[2].name).toBe('scan.pdf');
    expect(await (await repo.fileBlob(receipt.files[2].path)).text()).toBe('%PDF-original');
  });

  test('a PDF without a page plan (whole file) also keeps the original', async () => {
    const { receipt } = await run([], 1);
    expect(receipt.files.map((f) => f.mime).at(-1)).toBe('application/pdf');
  });

  test('a PDF split into several receipts: each receipt gets its page images and a PDF', async () => {
    const { receipt } = await run([2, 3], 3);
    expect(receipt.files.map((f) => f.name)).toEqual(['scan-2.jpg', 'scan-3.jpg', expect.stringMatching(/\.pdf$/)]);
    expect(receipt.files[2].mime).toBe('application/pdf');
  });
});

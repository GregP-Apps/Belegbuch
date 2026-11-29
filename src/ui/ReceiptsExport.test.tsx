import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createMemoryRepo } from '../data/memoryRepo';
import type { Repo } from '../data/repo';
import type { Lang, ReceiptInput } from '../domain/types';
import { initI18n } from '../i18n';
import { RepoProvider } from './RepoContext';
import ReceiptsPage from './ReceiptsPage';

const input = (o: Partial<ReceiptInput> = {}): ReceiptInput => ({
  supplier: 'Hornbach', invoiceDate: '2026-11-14', invoiceNo: '', propertyId: 'prop-stadt', payerId: 'payer-anna',
  paymentDate: '2026-11-14', paymentMethod: 'card', note: '', status: 'unchecked',
  lines: [{ netCents: 23867, taxRate: 20, taxCents: 4773, grossCents: 28640, categoryId: 'cat-4' }], ...o,
});
const file = (name: string, type: string, body: string) => new File([body], name, { type });
const bytes = (b: Blob) => new Promise<ArrayBuffer>((res, rej) => {
  const fr = new FileReader();
  fr.onload = () => res(fr.result as ArrayBuffer);
  fr.onerror = () => rej(fr.error);
  fr.readAsArrayBuffer(b);
});

const downloads: { name: string; blob: Blob }[] = [];

beforeEach(() => {
  downloads.length = 0;
  const urls = new Map<string, Blob>();
  Object.assign(URL, {
    createObjectURL: (b: Blob) => { const u = `blob:t${urls.size}`; urls.set(u, b); return u; },
    revokeObjectURL: () => {},
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, blob: urls.get(this.getAttribute('href')!)! });
  });
});
afterEach(() => vi.restoreAllMocks());

async function renderList(repo: Repo, lang: Lang = 'de') {
  initI18n(lang);
  const user = (await repo.currentUser())!;
  render(
    <MemoryRouter>
      <RepoProvider repo={repo} user={{ ...user, lang }} onUserChange={() => {}}>
        <ReceiptsPage />
      </RepoProvider>
    </MemoryRouter>,
  );
}

async function seed() {
  const repo = createMemoryRepo();
  await repo.createReceipt(input(), [file('a.jpg', 'image/jpeg', 'AAA'), file('b.pdf', 'application/pdf', 'BBB')], 'k1');
  await repo.createReceipt(input({ supplier: 'Obi', payerId: 'payer-viktor', paymentDate: '2026-12-02' }), [file('c.png', 'image/png', 'CCC')], 'k2');
  await repo.createReceipt(input({ supplier: 'Entwurf', status: 'draft' }), [], 'k3');
  return repo;
}

const excelBtn = () => screen.findByRole('button', { name: 'Excel exportieren' });
const zipBtn = () => screen.findByRole('button', { name: 'ZIP mit Belegen exportieren' });

describe('receipt export buttons', () => {
  test('Excel download holds the listed receipts only (no drafts) and is named by date range', async () => {
    const repo = await seed();
    await renderList(repo);
    await userEvent.click(await excelBtn());
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0].name).toMatch(/^Belegbuch_2026-11-14_\d{4}-\d{2}-\d{2}\.xlsx$/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await bytes(downloads[0].blob));
    const ws = wb.getWorksheet('Belege')!;
    expect(ws.getCell('D2').value).toBe('Hornbach');
    expect(ws.getCell('D3').value).toBe('Obi');
    expect(ws.getCell('M2').value).toBe(286.4);
    expect(ws.getCell('D4').value).toBe(null);
    expect(ws.getCell('Q2').value).toBe('0001_2026-11-14_Hornbach_1.jpg; 0001_2026-11-14_Hornbach_2.pdf');
  });

  test('the export follows the active filter', async () => {
    const repo = await seed();
    await renderList(repo);
    await userEvent.selectOptions(await screen.findByLabelText('Bezahlt von'), 'payer-viktor');
    await waitFor(() => expect(screen.getByText('1 Belege')).toBeInTheDocument());
    await userEvent.click(await excelBtn());
    await waitFor(() => expect(downloads).toHaveLength(1));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await bytes(downloads[0].blob));
    const ws = wb.getWorksheet('Belege')!;
    expect(ws.getCell('D2').value).toBe('Obi');
    expect(ws.getCell('A3').value).toBe('Summe');
  });

  test('ZIP contains workbook and every file, names match the fileNames column', async () => {
    const repo = await seed();
    await renderList(repo);
    await userEvent.click(await zipBtn());
    await waitFor(() => expect(downloads).toHaveLength(1));
    const { name, blob } = downloads[0];
    expect(name).toMatch(/^Belegbuch_2026-11-14_\d{4}-\d{2}-\d{2}\.zip$/);
    const zip = await JSZip.loadAsync(await bytes(blob));
    const entries = Object.keys(zip.files).filter((n) => !zip.files[n].dir).sort();
    const xlsxName = entries.find((n) => n.endsWith('.xlsx'))!;
    expect(xlsxName).toBe(name.replace('.zip', '.xlsx'));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await zip.file(xlsxName)!.async('arraybuffer'));
    const ws = wb.getWorksheet('Belege')!;
    const listed = [ws.getCell('Q2').value, ws.getCell('Q3').value].join('; ').split('; ').map((n) => `belege/${n}`);
    expect(entries.filter((n) => n.startsWith('belege/'))).toEqual(listed.sort());
    expect(await zip.file('belege/0002_2026-12-02_Obi_1.png')!.async('string')).toBe('CCC');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('progress is shown and both buttons are disabled while exporting', async () => {
    const repo = await seed();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const orig = repo.fileBlob.bind(repo);
    vi.spyOn(repo, 'fileBlob').mockImplementation(async (p) => { await gate; return orig(p); });
    await renderList(repo);
    await userEvent.click(await zipBtn());
    expect(await screen.findByText('Dateien werden geladen: 0 von 3')).toBeInTheDocument();
    expect(await excelBtn()).toBeDisabled();
    expect(await zipBtn()).toBeDisabled();
    release();
    await waitFor(() => expect(downloads).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Excel exportieren' })).toBeEnabled());
    expect(screen.queryByText(/Dateien werden geladen/)).not.toBeInTheDocument();
  });

  test('a file that cannot be loaded gives a warning, a Hinweise sheet and a complete-otherwise ZIP', async () => {
    const repo = await seed();
    const orig = repo.fileBlob.bind(repo);
    const [first] = await repo.listReceipts();
    const broken = first.files[0].path;
    vi.spyOn(repo, 'fileBlob').mockImplementation(async (p) => { if (p === broken) throw new Error('x'); return orig(p); });
    await renderList(repo);
    await userEvent.click(await zipBtn());
    await waitFor(() => expect(downloads).toHaveLength(1));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('1 Datei(en) konnten nicht geladen werden');
    expect(alert).toHaveTextContent('Hornbach');
    const zip = await JSZip.loadAsync(await bytes(downloads[0].blob));
    const xlsxName = Object.keys(zip.files).find((n) => n.endsWith('.xlsx'))!;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await zip.file(xlsxName)!.async('arraybuffer'));
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Belege', 'Summen', 'Hinweise']);
    const names = Object.keys(zip.files).filter((n) => n.startsWith('belege/') && !zip.files[n].dir);
    expect(names).toHaveLength(2);
    const col = wb.getWorksheet('Belege')!.getCell('Q2').value as string;
    for (const n of col.split('; ').filter(Boolean)) expect(names).toContain(`belege/${n}`);
  });

  test('a failing export shows an alert and re-enables the buttons', async () => {
    const repo = await seed();
    await renderList(repo);
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => { throw new Error('boom'); });
    await userEvent.click(await excelBtn());
    expect(await screen.findByRole('alert')).toHaveTextContent('Der Export ist fehlgeschlagen');
    expect(await excelBtn()).toBeEnabled();
  });

  test('buttons are disabled when the list is empty', async () => {
    await renderList(createMemoryRepo());
    expect(await excelBtn()).toBeDisabled();
    expect(await zipBtn()).toBeDisabled();
  });

  test('Russian labels and Russian workbook headers', async () => {
    const repo = await seed();
    await renderList(repo, 'ru');
    await userEvent.click(await screen.findByRole('button', { name: 'Экспорт в Excel' }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(screen.getByRole('button', { name: 'Экспорт ZIP с чеками' })).toBeEnabled();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await bytes(downloads[0].blob));
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Чеки', 'Итоги']);
    expect(wb.getWorksheet('Чеки')!.getCell('M1').value).toBe('Брутто');
  });
});

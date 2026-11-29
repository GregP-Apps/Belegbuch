import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createMemoryRepo } from '../data/memoryRepo';
import type { Repo } from '../data/repo';
import { initI18n } from '../i18n';

vi.mock('../ocr/prepareImage', () => ({ prepareImage: vi.fn() }));
vi.mock('../ocr/recognize', () => ({ recognize: vi.fn(), disposeRecognizer: vi.fn() }));
vi.mock('../ocr/splitPdf', () => ({ splitPdf: vi.fn() }));

import { prepareImage } from '../ocr/prepareImage';
import { recognize } from '../ocr/recognize';
import { splitPdf } from '../ocr/splitPdf';
import BatchPage from './BatchPage';
import ReceiptsPage from './ReceiptsPage';
import { RepoProvider } from './RepoContext';
import StatsPage from './StatsPage';

const TEXT = ['Baumarkt Huber', 'Rechnungsdatum 14.03.2026', 'Rechnung Nr. R-1001', 'Summe 286,40 EUR',
  '20 % USt 47,73 238,67 286,40'].join('\n');
const jpeg = () => new Blob(['jpeg'], { type: 'image/jpeg' });
const png = (name: string) => new File(['png'], name, { type: 'image/png' });
const pdf = (name = 'scan.pdf') => new File(['%PDF'], name, { type: 'application/pdf' });
const pages = (n: number, text = '') =>
  Array.from({ length: n }, (_, i) => ({ page: i + 1, text, image: jpeg() }));
const plain = (s: string | null) => (s ?? '').replace(/ /g, ' ');

async function renderPage(repo: Repo = createMemoryRepo()) {
  const user = (await repo.currentUser())!;
  render(
    <MemoryRouter initialEntries={['/stapel']}>
      <RepoProvider repo={repo} user={user} onUserChange={() => {}}>
        <Routes>
          <Route path="/stapel" element={<BatchPage />} />
          <Route path="/belege" element={<ReceiptsPage />} />
          <Route path="/" element={<StatsPage />} />
        </Routes>
      </RepoProvider>
    </MemoryRouter>,
  );
  await screen.findByLabelText('Dateien wählen');
  return repo;
}

const drafts = (repo: Repo) => repo.listReceipts({ status: 'draft' });
const choose = (...files: File[]) => userEvent.upload(screen.getByLabelText('Dateien wählen'), files);
const startButton = () => screen.getByRole('button', { name: 'Entwürfe anlegen' });
const pendingList = () => screen.findByRole('list', { name: 'Zu bestätigen' });

async function createThree(repo: Repo) {
  vi.mocked(splitPdf).mockResolvedValue(pages(1, TEXT));
  await choose(png('a.png'), png('b.png'), pdf());
  await userEvent.click(startButton());
  await waitFor(async () => expect(await drafts(repo)).toHaveLength(3));
}

async function fillAndSave(opts: { property?: boolean; payer?: boolean } = { property: true, payer: true }) {
  if (opts.property) await userEvent.click(screen.getByRole('radio', { name: /Stadtwohnung/ }));
  if (opts.payer) await userEvent.click(screen.getByRole('radio', { name: 'Anna' }));
  await userEvent.selectOptions(screen.getByLabelText('Kategorie'), 'Instandhaltung');
  await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
}


/** Plain-HTTP origins (e.g. the phone on the home network) have no crypto.randomUUID. */
function withoutRandomUuid() {
  // An own property hides the prototype's method; deleting it brings the method back.
  Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
  return () => { delete (crypto as { randomUUID?: unknown }).randomUUID; };
}

beforeEach(() => {
  initI18n('de');
  URL.createObjectURL = vi.fn(() => 'blob:thumb');
  URL.revokeObjectURL = vi.fn();
  vi.mocked(prepareImage).mockReset().mockResolvedValue(jpeg());
  vi.mocked(recognize).mockReset().mockResolvedValue(TEXT);
  vi.mocked(splitPdf).mockReset();
});

describe('BatchPage', () => {
  test('drei Dateien ergeben drei Entwürfe in "Zu bestätigen"', async () => {
    const repo = await renderPage();
    await createThree(repo);
    const list = await pendingList();
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(3));
    const all = await drafts(repo);
    expect(all.every((r) => r.status === 'draft')).toBe(true);
    // images: one prepared JPEG; the PDF: its rendered page, then the original PDF
    expect(all.map((r) => r.files.map((f) => f.mime).join(',')).sort()).toEqual([
      'image/jpeg', 'image/jpeg', 'image/jpeg,application/pdf']);
    // PDF page with text layer: that text is used, nothing is OCR'd for it
    expect(all.filter((r) => r.supplier === 'Baumarkt Huber')).toHaveLength(3);
    expect(all[0].invoiceDate).toBe('2026-03-14');
    expect(all[0].invoiceNo).toBe('R-1001');
    expect(all[0].lines[0].grossCents).toBe(28640);
    expect(all[0].files[0].mime).toBe('image/jpeg');
    expect(within(list).getAllByText('Baumarkt Huber')).toHaveLength(3);
    expect(within(list).getAllByText(/Anna/).length).toBe(3);
  });

  test('PDF mit 4 Seiten, Seiten 2+3 zusammengefasst, ergibt 3 Entwürfe', async () => {
    vi.mocked(splitPdf).mockResolvedValue(pages(4, TEXT));
    const repo = await renderPage();
    await choose(pdf());
    expect(await screen.findByAltText('Seite 4')).toBeInTheDocument();
    expect(screen.queryByLabelText('Seite 1 gehört zum vorigen Beleg')).not.toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Seite 3 gehört zum vorigen Beleg'));
    expect(screen.getByText('Belege: 3')).toBeInTheDocument();
    await userEvent.click(startButton());
    await waitFor(async () => expect(await drafts(repo)).toHaveLength(3));
    const counts = (await drafts(repo)).map((r) => r.files.length).sort();
    // every receipt: its page images, then a PDF
    expect(counts).toEqual([2, 2, 3]);
    expect((await drafts(repo)).every((r) => r.files[r.files.length - 1].mime === 'application/pdf')).toBe(true);
    const names = (await screen.findAllByText(/scan\.pdf \(/)).map((n) => n.textContent);
    expect(names).toEqual(['scan.pdf (Seite 1)', 'scan.pdf (Seiten 2, 3)', 'scan.pdf (Seite 4)']);
  });

  test('PDF-Seiten gehen mit Text und Bild an die Erkennung (diese entscheidet über OCR)', async () => {
    vi.mocked(splitPdf).mockResolvedValue(pages(1, ''));
    const repo = await renderPage();
    await choose(pdf());
    await userEvent.click(await screen.findByRole('button', { name: 'Entwürfe anlegen' }));
    await waitFor(async () => expect(await drafts(repo)).toHaveLength(1));
    expect(recognize).toHaveBeenCalledWith({ text: '', image: expect.any(Blob) });
    expect((await drafts(repo))[0].supplier).toBe('Baumarkt Huber');
  });

  test('beim Bestätigen: Seitenbild sofort, das PDF wird erst beim Öffnen signiert', async () => {
    vi.mocked(splitPdf).mockResolvedValue(pages(1, TEXT));
    const repo = await renderPage();
    await choose(pdf());
    await userEvent.click(await screen.findByRole('button', { name: 'Entwürfe anlegen' }));
    await waitFor(async () => expect(await drafts(repo)).toHaveLength(1));
    const sign = vi.spyOn(repo, 'fileUrl');
    await userEvent.click(await screen.findByRole('button', { name: 'Bestätigen' }));
    const pdfButton = await screen.findByRole('button', { name: 'PDF öffnen' });
    const [draft] = await drafts(repo);
    const pdfPath = draft.files[1].path;
    expect(sign.mock.calls.map((c) => c[0])).not.toContain(pdfPath);
    const win = { location: { href: '' }, opener: {}, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(win as unknown as Window);
    await userEvent.click(pdfButton);
    await waitFor(() => expect(win.location.href).not.toBe(''));
    expect(sign).toHaveBeenLastCalledWith(pdfPath);
    open.mockRestore();
  });

  test('ohne crypto.randomUUID (unsicherer Ursprung) entstehen trotzdem Entwürfe', async () => {
    const restore = withoutRandomUuid();
    try {
      const repo = await renderPage();
      await choose(png('a.png'), png('b.png'));
      await userEvent.click(startButton());
      await waitFor(async () => expect(await drafts(repo)).toHaveLength(2));
    } finally {
      restore();
    }
  });

  test('Bestätigen übernimmt Liegenschaft und Zahler des vorigen', async () => {
    const repo = await renderPage();
    await createThree(repo);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Bestätigen' }))[0]);
    expect(await screen.findByRole('radio', { name: 'Anna' })).not.toBeChecked();
    await fillAndSave();
    // next draft: property and payer preselected, form is the same screen
    await waitFor(() => expect(screen.getByRole('radio', { name: /Stadtwohnung/ })).toBeChecked());
    expect(screen.getByRole('radio', { name: 'Anna' })).toBeChecked();
    expect(screen.getByLabelText('Lieferant')).toHaveValue('Baumarkt Huber');
    await userEvent.selectOptions(screen.getByLabelText('Kategorie'), 'Instandhaltung');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(async () => expect(await repo.listReceipts({ status: 'unchecked' })).toHaveLength(2));
    const done = (await repo.listReceipts({ status: 'unchecked' }));
    expect(done.every((r) => r.propertyId === 'prop-stadt' && r.payerId === 'payer-anna')).toBe(true);
  });

  test('nach dem letzten Entwurf erscheint der Fertig-Zustand mit Links', async () => {
    vi.mocked(splitPdf).mockResolvedValue(pages(1, TEXT));
    const repo = await renderPage();
    await choose(png('a.png'));
    await userEvent.click(startButton());
    await userEvent.click(await screen.findByRole('button', { name: 'Bestätigen' }));
    await fillAndSave();
    expect(await screen.findByText('Alle Entwürfe sind bestätigt.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Zur Belegliste' })).toHaveAttribute('href', '/belege');
    expect(screen.getByRole('link', { name: 'Zur Statistik' })).toHaveAttribute('href', '/');
    expect(await drafts(repo)).toHaveLength(0);
  });

  test('Entwürfe erscheinen nicht in Statistik und Belegliste', async () => {
    const repo = await renderPage();
    await createThree(repo);
    expect(await repo.listReceipts()).toHaveLength(3);
    render(
      <MemoryRouter>
        <RepoProvider repo={repo} user={(await repo.currentUser())!} onUserChange={() => {}}>
          <ReceiptsPage />
          <StatsPage />
        </RepoProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Noch keine Belege erfasst.')).toBeInTheDocument();
    expect(await screen.findByText(/Hier erscheinen die Summen/)).toBeInTheDocument();
  });

  test('Erkennungsfehler bei einer Datei hält die anderen nicht auf', async () => {
    vi.mocked(recognize).mockRejectedValueOnce(new Error('ocr')).mockResolvedValue(TEXT);
    const repo = await renderPage();
    await choose(png('a.png'), png('b.png'), png('c.png'));
    await userEvent.click(startButton());
    await waitFor(async () => expect(await drafts(repo)).toHaveLength(3));
    const all = await drafts(repo);
    expect(all.filter((r) => r.supplier === '')).toHaveLength(1);
    expect(all.filter((r) => r.supplier === 'Baumarkt Huber')).toHaveLength(2);
    expect(all.every((r) => r.files.length === 1)).toBe(true);
    const failed = await screen.findAllByText(/Erkennung nicht möglich/);
    expect(failed).toHaveLength(1);
  });

  test('ein nicht lesbares Bild bleibt als Original erhalten', async () => {
    vi.mocked(prepareImage).mockRejectedValueOnce(new Error('decode'));
    const repo = await renderPage();
    await choose(png('kaputt.png'));
    await userEvent.click(startButton());
    await waitFor(async () => expect(await drafts(repo)).toHaveLength(1));
    expect((await drafts(repo))[0].files[0].name).toBe('kaputt.png');
    expect(recognize).not.toHaveBeenCalled();
  });

  test('Fortschritt "2 von 3" wird angezeigt', async () => {
    let release: (text: string) => void = () => {};
    vi.mocked(recognize).mockReset()
      .mockResolvedValueOnce(TEXT)
      .mockImplementationOnce(() => new Promise<string>((r) => { release = r; }))
      .mockResolvedValue(TEXT);
    const repo = await renderPage();
    await choose(png('a.png'), png('b.png'), png('c.png'));
    await userEvent.click(startButton());
    expect(await screen.findByText('2 von 3')).toBeInTheDocument();
    expect(startButton()).toBeDisabled();
    release(TEXT);
    await waitFor(async () => expect(await drafts(repo)).toHaveLength(3));
    await waitFor(() => expect(screen.queryByText(/^\d von 3$/)).not.toBeInTheDocument());
  });

  test('nach Neuladen sind die Entwürfe noch da, älteste zuerst, mit Hochladendem', async () => {
    const viktor = createMemoryRepo({ signedInAs: 'u-viktor' });
    vi.mocked(splitPdf).mockResolvedValue(pages(1, TEXT));
    await renderPage(viktor);
    await choose(png('a.png'), png('b.png'));
    await userEvent.click(startButton());
    await waitFor(async () => expect(await drafts(viktor)).toHaveLength(2));
    document.body.innerHTML = '';
    const anna = createMemoryRepo({ shareWith: viktor, signedInAs: 'u-anna' });
    await renderPage(anna);
    const list = await pendingList();
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));
    expect(within(list).getAllByText(/Viktor/)).toHaveLength(2);
    const mine = await drafts(anna);
    expect(mine.map((r) => r.seqNo)).toEqual([1, 2]);
  });

  test('Mitglied darf fremden Entwurf nicht bestätigen: übersetzte Fehlermeldung', async () => {
    const anna = createMemoryRepo({ signedInAs: 'u-anna' });
    vi.mocked(splitPdf).mockResolvedValue(pages(1, TEXT));
    await renderPage(anna);
    await choose(png('a.png'));
    await userEvent.click(startButton());
    await waitFor(async () => expect(await drafts(anna)).toHaveLength(1));
    document.body.innerHTML = '';
    const viktor = createMemoryRepo({ shareWith: anna, signedInAs: 'u-viktor' });
    await renderPage(viktor);
    await userEvent.click(await screen.findByRole('button', { name: 'Bestätigen' }));
    await userEvent.click(await screen.findByRole('radio', { name: /Stadtwohnung/ }));
    await userEvent.click(screen.getByRole('radio', { name: 'Viktor' }));
    await userEvent.selectOptions(screen.getByLabelText('Kategorie'), 'cat-4');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Dazu fehlt die Berechtigung.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Zurück zur Liste' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Verwerfen' }));
    await userEvent.click(screen.getByRole('button', { name: 'Ja, verwerfen' }));
    expect(await screen.findByText('Dazu fehlt die Berechtigung.')).toBeInTheDocument();
    expect(await drafts(viktor)).toHaveLength(1);
  });

  test('Verwerfen mit Rückfrage entfernt den Entwurf (weich gelöscht)', async () => {
    const repo = await renderPage();
    vi.mocked(splitPdf).mockResolvedValue(pages(1, TEXT));
    await choose(png('a.png'), png('b.png'));
    await userEvent.click(startButton());
    await waitFor(async () => expect(await drafts(repo)).toHaveLength(2));
    const confirmSpy = vi.spyOn(window, 'confirm');
    await userEvent.click((await screen.findAllByRole('button', { name: 'Verwerfen' }))[0]);
    expect(await drafts(repo)).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'Nein, behalten' }));
    expect(await drafts(repo)).toHaveLength(2);
    await userEvent.click((await screen.findAllByRole('button', { name: 'Verwerfen' }))[0]);
    await userEvent.click(screen.getByRole('button', { name: 'Ja, verwerfen' }));
    await waitFor(async () => expect(await drafts(repo)).toHaveLength(1));
    expect(confirmSpy).not.toHaveBeenCalled();
  });

  test('Netzwerkfehler: erneuter Versuch verwendet denselben Schlüssel, kein Duplikat', async () => {
    const repo = await renderPage();
    const create = vi.spyOn(repo, 'createReceipt').mockRejectedValueOnce(new Error('network'));
    await choose(png('a.png'), png('b.png'));
    await userEvent.click(startButton());
    await waitFor(async () => expect(await drafts(repo)).toHaveLength(1));
    expect(await screen.findByText(/Anlegen fehlgeschlagen/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(async () => expect(await drafts(repo)).toHaveLength(2));
    const keys = create.mock.calls.map((c) => c[2]);
    expect(keys[0]).toBe(keys[2]);
    expect(new Set(keys).size).toBe(2);
    expect(plain(screen.getByRole('list', { name: 'Zu bestätigen' }).textContent)).toBeTruthy();
  });
  test('Doppelklick auf "Entwürfe anlegen" legt jede Datei nur einmal an', async () => {
    const repo = await renderPage();
    const create = vi.spyOn(repo, 'createReceipt');
    const rates = repo.listTaxRates.bind(repo);
    vi.spyOn(repo, 'listTaxRates').mockImplementation(() => new Promise((r) => setTimeout(() => r(rates()), 30)));
    await choose(png('a.png'), png('b.png'));
    await userEvent.dblClick(startButton());
    await waitFor(async () => expect(await drafts(repo)).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 50));
    expect(create).toHaveBeenCalledTimes(2);
    expect(await drafts(repo)).toHaveLength(2);
  });

  test('nach vollständig gescheitertem Lauf bleibt der Hauptknopf gesperrt, Wiederholung nutzt dieselben Schlüssel', async () => {
    const repo = await renderPage();
    const create = vi.spyOn(repo, 'createReceipt').mockRejectedValue(new Error('network'));
    await choose(png('a.png'), png('b.png'));
    await userEvent.click(startButton());
    await screen.findAllByText(/Anlegen fehlgeschlagen/);
    expect(startButton()).toBeDisabled();
    const firstKeys = create.mock.calls.map((c) => c[2]);
    create.mockRestore();
    const retry = vi.spyOn(repo, 'createReceipt');
    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(async () => expect(await drafts(repo)).toHaveLength(2));
    expect(retry.mock.calls.map((c) => c[2])).toEqual(firstKeys);
  });

  test('Datei mit gescheitertem Eintrag kann nicht entfernt werden', async () => {
    const repo = await renderPage();
    vi.spyOn(repo, 'createReceipt').mockRejectedValueOnce(new Error('network'));
    await choose(png('a.png'));
    await userEvent.click(startButton());
    await screen.findByText(/Anlegen fehlgeschlagen/);
    expect(screen.getByRole('button', { name: 'a.png entfernen' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(async () => expect(await drafts(repo)).toHaveLength(1));
  });

  test('Bildvorschau ist ein verkleinertes Bild, nicht die Originaldatei', async () => {
    const small = new Blob(['small'], { type: 'image/jpeg' });
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 4000, height: 3000, close: vi.fn() }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(small));
    const create = vi.fn((b: Blob | MediaSource) => (b === small ? 'blob:small' : 'blob:other'));
    URL.createObjectURL = create;
    await renderPage();
    const file = png('foto.png');
    await choose(file);
    const img = await screen.findByAltText('Vorschau des Belegs');
    expect(img).toHaveAttribute('src', 'blob:small');
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(create).not.toHaveBeenCalledWith(file);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});

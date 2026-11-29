import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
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
import CapturePage from './CapturePage';
import { RepoProvider } from './RepoContext';

const TEXT = ['Baumarkt Huber', 'Rechnungsdatum 14.03.2026', 'Rechnung Nr. R-1001', 'Summe 286,40 EUR',
  '20 % USt 47,73 238,67 286,40'].join('\n');

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname}</p>;
}

async function renderPage(repo: Repo = createMemoryRepo()) {
  const user = (await repo.currentUser())!;
  render(
    <MemoryRouter initialEntries={['/erfassen']}>
      <RepoProvider repo={repo} user={user} onUserChange={() => {}}>
        <Routes>
          <Route path="/erfassen" element={<CapturePage />} />
          <Route path="/belege/:id" element={<Where />} />
        </Routes>
      </RepoProvider>
    </MemoryRouter>,
  );
  await screen.findByLabelText('Lieferant');
  return repo;
}

const png = (name = 'scan.png') => new File(['png'], name, { type: 'image/png' });
const pdf = () => new File(['%PDF'], 'rechnung.pdf', { type: 'application/pdf' });


/** Plain-HTTP origins (e.g. the phone on the home network) have no crypto.randomUUID. */
function withoutRandomUuid() {
  // An own property hides the prototype's method; deleting it brings the method back.
  Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
  return () => { delete (crypto as { randomUUID?: unknown }).randomUUID; };
}

beforeEach(() => {
  initI18n('de');
  vi.mocked(prepareImage).mockReset();
  vi.mocked(recognize).mockReset();
  vi.mocked(splitPdf).mockReset();
});

describe('CapturePage', () => {
  test('Link "Mehrere Belege nachtragen" führt zur Stapelerfassung', async () => {
    await renderPage();
    expect(screen.getByRole('link', { name: 'Mehrere Belege nachtragen' })).toHaveAttribute('href', '/stapel');
  });

  test('Dateiwahl nimmt Bilder und PDF, Kamera-Schaltfläche nutzt capture=environment', async () => {
    await renderPage();
    const file = screen.getByLabelText('Datei wählen');
    expect(file).toHaveAttribute('accept', 'image/*,application/pdf');
    const camera = screen.getByLabelText('Foto aufnehmen');
    expect(camera).toHaveAttribute('capture', 'environment');
    expect(camera).toHaveAttribute('accept', 'image/*');
  });

  test('Foto: Erkennung füllt Vorschläge, hochgeladen wird das aufbereitete JPEG', async () => {
    const jpeg = new Blob(['jpeg'], { type: 'image/jpeg' });
    vi.mocked(prepareImage).mockResolvedValue(jpeg);
    vi.mocked(recognize).mockResolvedValue(TEXT);
    const repo = await renderPage();
    await userEvent.upload(screen.getByLabelText('Datei wählen'), png());
    await waitFor(() => expect(screen.getByLabelText('Lieferant')).toHaveValue('Baumarkt Huber'));
    expect(screen.getByLabelText('Rechnungsdatum')).toHaveValue('2026-03-14');
    expect(screen.getByLabelText('Brutto')).toHaveValue('286,40');
    expect(screen.getAllByText('Vorschlag').length).toBeGreaterThan(0);
    expect(recognize).toHaveBeenCalledWith(jpeg);
    expect(await repo.listReceipts()).toHaveLength(0);

    await userEvent.click(screen.getByRole('radio', { name: /Stadtwohnung/ }));
    await userEvent.click(screen.getByRole('radio', { name: 'Anna' }));
    await userEvent.selectOptions(screen.getByLabelText('Kategorie'), 'Instandhaltung');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toMatch(/^\/belege\/r-/));
    const [saved] = await repo.listReceipts();
    expect(saved.files).toHaveLength(1);
    expect(saved.files[0]).toMatchObject({ mime: 'image/jpeg', name: 'scan.jpg' });
    expect(await (await repo.fileBlob(saved.files[0].path)).text()).toBe('jpeg');
  });

  test('PDF: Seite 1 wird erkannt, die Original-PDF wird angehängt', async () => {
    const page1 = { page: 1, text: TEXT, image: new Blob(['p1'], { type: 'image/jpeg' }) };
    const page2 = { page: 2, text: 'Seite zwei', image: new Blob(['p2'], { type: 'image/jpeg' }) };
    vi.mocked(splitPdf).mockResolvedValue([page1, page2]);
    vi.mocked(recognize).mockResolvedValue(TEXT);
    const repo = await renderPage();
    const file = pdf();
    await userEvent.upload(screen.getByLabelText('Datei wählen'), file);
    await waitFor(() => expect(screen.getByLabelText('Brutto')).toHaveValue('286,40'));
    expect(recognize).toHaveBeenCalledWith({ text: page1.text, image: page1.image });
    expect(prepareImage).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('radio', { name: /Stadtwohnung/ }));
    await userEvent.click(screen.getByRole('radio', { name: 'Anna' }));
    await userEvent.selectOptions(screen.getByLabelText('Kategorie'), 'Instandhaltung');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.getByTestId('where')).toBeInTheDocument());
    const [saved] = await repo.listReceipts();
    expect(saved.files).toHaveLength(1);
    expect(saved.files[0]).toMatchObject({ mime: 'application/pdf', name: 'rechnung.pdf' });
    expect(await repo.fileBlob(saved.files[0].path)).toBe(file);
  });

  test('Erkennung schlägt fehl: Hinweis, Formular bleibt benutzbar, Datei wird trotzdem angehängt', async () => {
    vi.mocked(prepareImage).mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));
    vi.mocked(recognize).mockRejectedValue(new Error('ocr'));
    const repo = await renderPage();
    await userEvent.upload(screen.getByLabelText('Datei wählen'), png());
    expect(await screen.findByText(/Erkennung nicht möglich/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Lieferant'), 'Hand');
    await userEvent.click(screen.getByRole('radio', { name: /Stadtwohnung/ }));
    await userEvent.click(screen.getByRole('radio', { name: 'Anna' }));
    await userEvent.type(screen.getByLabelText('Rechnungsdatum'), '2026-03-14');
    await userEvent.type(screen.getByLabelText('Brutto'), '5,00');
    await userEvent.selectOptions(screen.getByLabelText('Kategorie'), 'Sonstiges');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.getByTestId('where')).toBeInTheDocument());
    expect((await repo.listReceipts())[0].files).toHaveLength(1);
  });

  test('nicht lesbares Bild: Hinweis, das Original wird angehängt', async () => {
    vi.mocked(prepareImage).mockRejectedValue(new Error('invalid'));
    await renderPage();
    await userEvent.upload(screen.getByLabelText('Datei wählen'), png());
    expect(await screen.findByText(/Erkennung nicht möglich/)).toBeInTheDocument();
    expect(recognize).not.toHaveBeenCalled();
    expect(screen.queryByText(/keine Datei angehängt/)).not.toBeInTheDocument();
  });

  test('ohne crypto.randomUUID (unsicherer Ursprung) lässt sich trotzdem speichern', async () => {
    const restore = withoutRandomUuid();
    try {
      vi.mocked(prepareImage).mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));
      vi.mocked(recognize).mockResolvedValue(TEXT);
      const repo = await renderPage();
      await userEvent.upload(screen.getByLabelText('Datei wählen'), png());
      await waitFor(() => expect(screen.getByLabelText('Lieferant')).toHaveValue('Baumarkt Huber'));
      await userEvent.click(screen.getByRole('radio', { name: /Stadtwohnung/ }));
      await userEvent.click(screen.getByRole('radio', { name: 'Anna' }));
      await userEvent.selectOptions(screen.getByLabelText('Kategorie'), 'Instandhaltung');
      await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
      await waitFor(() => expect(screen.getByTestId('where')).toBeInTheDocument());
      expect(await repo.listReceipts()).toHaveLength(1);
    } finally {
      restore();
    }
  });

  test('anderer Dateityp wird abgelehnt', async () => {
    await renderPage();
    const input = screen.getByLabelText('Datei wählen');
    // applyAccept: false so the test can hand over a file the picker would normally hide.
    await userEvent.setup({ applyAccept: false }).upload(input, new File(['x'], 'a.txt', { type: 'text/plain' }));
    expect(await screen.findByText(/Dateityp wird nicht unterstützt/)).toBeInTheDocument();
    expect(screen.getByText(/keine Datei angehängt/)).toBeInTheDocument();
  });

  describe('mehrere Fotos für einen Beleg', () => {
    const jpegOf = (f: Blob) => new Blob([`jpeg:${(f as File).name}`], { type: 'image/jpeg' });

    async function saveForm() {
      await userEvent.click(screen.getByRole('radio', { name: /Stadtwohnung/ }));
      await userEvent.click(screen.getByRole('radio', { name: 'Anna' }));
      await userEvent.selectOptions(screen.getByLabelText('Kategorie'), 'Instandhaltung');
      await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
      await waitFor(() => expect(screen.getByTestId('where')).toBeInTheDocument());
    }

    test('die Dateiwahl erlaubt mehrere Dateien; "Weiteres Foto" gibt es erst mit einem Foto', async () => {
      vi.mocked(prepareImage).mockImplementation(async (f) => jpegOf(f));
      vi.mocked(recognize).mockResolvedValue(TEXT);
      await renderPage();
      expect(screen.getByLabelText('Datei wählen')).toHaveAttribute('multiple');
      expect(screen.queryByLabelText('Weiteres Foto hinzufügen')).not.toBeInTheDocument();
      await userEvent.upload(screen.getByLabelText('Datei wählen'), png('a.png'));
      const add = await screen.findByLabelText('Weiteres Foto hinzufügen');
      expect(add).toHaveAttribute('multiple');
      expect(add).toHaveAttribute('accept', 'image/*');
    });

    test('zwei Fotos: erkannt wird nur das erste, beide werden in Reihenfolge hochgeladen', async () => {
      vi.mocked(prepareImage).mockImplementation(async (f) => jpegOf(f));
      vi.mocked(recognize).mockResolvedValue(TEXT);
      const repo = await renderPage();
      await userEvent.upload(screen.getByLabelText('Foto aufnehmen'), png('a.png'));
      await waitFor(() => expect(screen.getByLabelText('Lieferant')).toHaveValue('Baumarkt Huber'));
      await userEvent.upload(screen.getByLabelText('Weiteres Foto hinzufügen'), png('b.png'));
      expect(await screen.findByAltText('Vorschau des Belegs, Bild 2')).toBeInTheDocument();
      expect(screen.getByAltText('Vorschau des Belegs, Bild 1')).toBeInTheDocument();
      expect(recognize).toHaveBeenCalledTimes(1);
      await saveForm();
      const [saved] = await repo.listReceipts();
      expect(saved.files.map((f) => f.name)).toEqual(['a.jpg', 'b.jpg']);
      expect(await (await repo.fileBlob(saved.files[1].path)).text()).toBe('jpeg:b.png');
    });

    test('mehrere Fotos auf einmal gewählt: alle in Reihenfolge, Erkennung am ersten', async () => {
      vi.mocked(prepareImage).mockImplementation(async (f) => jpegOf(f));
      vi.mocked(recognize).mockResolvedValue(TEXT);
      const repo = await renderPage();
      await userEvent.upload(screen.getByLabelText('Datei wählen'), [png('a.png'), png('b.png'), png('c.png')]);
      expect(await screen.findByAltText('Vorschau des Belegs, Bild 3')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByLabelText('Lieferant')).toHaveValue('Baumarkt Huber'));
      expect(recognize).toHaveBeenCalledTimes(1);
      expect(await (await vi.mocked(recognize).mock.calls[0][0] as Blob).text()).toBe('jpeg:a.png');
      await saveForm();
      expect((await repo.listReceipts())[0].files.map((f) => f.name)).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
    });

    test('ein Foto lässt sich aus der Auswahl entfernen', async () => {
      vi.mocked(prepareImage).mockImplementation(async (f) => jpegOf(f));
      vi.mocked(recognize).mockResolvedValue(TEXT);
      const repo = await renderPage();
      await userEvent.upload(screen.getByLabelText('Datei wählen'), [png('a.png'), png('b.png')]);
      await userEvent.click(await screen.findByRole('button', { name: 'Bild 1 entfernen' }));
      expect(screen.queryByAltText('Vorschau des Belegs, Bild 2')).not.toBeInTheDocument();
      await saveForm();
      expect((await repo.listReceipts())[0].files.map((f) => f.name)).toEqual(['b.jpg']);
    });

    test('ein PDF ersetzt die Fotos, Fotos ersetzen ein PDF', async () => {
      vi.mocked(prepareImage).mockImplementation(async (f) => jpegOf(f));
      vi.mocked(recognize).mockResolvedValue(TEXT);
      vi.mocked(splitPdf).mockResolvedValue([{ page: 1, text: TEXT, image: new Blob(['p1'], { type: 'image/jpeg' }) }]);
      const repo = await renderPage();
      await userEvent.upload(screen.getByLabelText('Datei wählen'), [png('a.png'), png('b.png')]);
      await screen.findByAltText('Vorschau des Belegs, Bild 2');
      await userEvent.upload(screen.getByLabelText('Datei wählen'), pdf());
      await waitFor(() => expect(screen.queryByAltText('Vorschau des Belegs, Bild 2')).not.toBeInTheDocument());
      expect(screen.queryByLabelText('Weiteres Foto hinzufügen')).not.toBeInTheDocument();
      await userEvent.upload(screen.getByLabelText('Datei wählen'), png('c.png'));
      await waitFor(() => expect(screen.getByLabelText('Weiteres Foto hinzufügen')).toBeInTheDocument());
      await saveForm();
      expect((await repo.listReceipts())[0].files.map((f) => f.name)).toEqual(['c.jpg']);
    });
  });
});

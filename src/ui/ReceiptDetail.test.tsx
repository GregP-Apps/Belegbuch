import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createMemoryRepo } from '../data/memoryRepo';
import type { Repo } from '../data/repo';
import { initI18n } from '../i18n';
import type { Lang, Receipt } from '../domain/types';
import ReceiptDetail from './ReceiptDetail';
import { RepoProvider } from './RepoContext';

const plain = (s: string | null) => (s ?? '').replace(/\u00a0/g, ' ');

async function add(repo: Repo, files: File[] = [], extra: Partial<Receipt> = {}): Promise<Receipt> {
  return repo.createReceipt(
    {
      supplier: 'Hornbach', invoiceDate: '2026-11-10', invoiceNo: 'R-77', propertyId: 'prop-stadt', payerId: 'payer-anna',
      paymentDate: '2026-11-14', paymentMethod: 'card', note: 'Fliesen', status: 'unchecked',
      lines: [
        { netCents: 10000, taxRate: 20, taxCents: 2000, grossCents: 12000, categoryId: 'cat-4' },
        { netCents: 5000, taxRate: 10, taxCents: 500, grossCents: 5500, categoryId: 'cat-5' },
      ],
      ...extra,
    },
    files,
    `k-${Math.random()}`,
  );
}

async function renderDetail(repo: Repo, id: string, lang: Lang = 'de', path = `/belege/${id}`) {
  initI18n(lang);
  const user = (await repo.currentUser())!;
  render(
    <MemoryRouter initialEntries={[path]}>
      <RepoProvider repo={repo} user={{ ...user, lang }} onUserChange={() => {}}>
        <Routes>
          <Route path="/belege" element={<p>LISTE</p>} />
          <Route path="/belege/:id" element={<ReceiptDetail />} />
          <Route path="/belege/:id/bearbeiten" element={<ReceiptDetail editing />} />
        </Routes>
      </RepoProvider>
    </MemoryRouter>,
  );
}

const member = (repo: Repo) => createMemoryRepo({ shareWith: repo, signedInAs: 'u-viktor' });

beforeEach(() => initI18n('de'));
afterEach(() => vi.restoreAllMocks());

describe('ReceiptDetail', () => {
  test('zeigt alle Felder, Positionen mit Kategorie und Buchungsklasse, Summen', async () => {
    const repo = createMemoryRepo();
    const cat = (await repo.listCategories()).find((c) => c.id === 'cat-4')!;
    await repo.saveCategory({ ...cat, bookingClass: '7200' });
    const r = await add(repo);
    await renderDetail(repo, r.id);
    expect(await screen.findByRole('heading', { name: 'Beleg Nr. 1' })).toBeInTheDocument();
    const page = plain(document.body.textContent);
    for (const s of ['Hornbach', 'R-77', '10.11.2026', '14.11.2026', 'Anna', 'Stadtwohnung', 'Karte', 'Fliesen', 'Instandhaltung', '7200', 'Möbel', '120,00 €', '55,00 €', '175,00 €', '150,00 €', '25,00 €']) {
      expect(page, s).toContain(s);
    }
    expect(screen.getByText('ungeprüft')).toBeInTheDocument();
  });

  test('Kategorien erscheinen in der Sprache des Benutzers', async () => {
    const repo = createMemoryRepo();
    const r = await add(repo);
    await renderDetail(repo, r.id, 'ru');
    expect(await screen.findByRole('heading', { name: 'Чек № 1' })).toBeInTheDocument();
    expect(document.body.textContent).toContain('Текущий ремонт');
    expect(document.body.textContent).toContain('14.11.2026');
  });

  test('Belegbild wird über repo.fileUrl geladen', async () => {
    const repo = createMemoryRepo();
    const spy = vi.spyOn(repo, 'fileUrl').mockResolvedValue('blob:test-image');
    const r = await add(repo, [new File(['x'], 'scan.jpg', { type: 'image/jpeg' })]);
    await renderDetail(repo, r.id);
    const img = await screen.findByRole('img', { name: 'Beleg, Seite 1' });
    expect(img).toHaveAttribute('src', 'blob:test-image');
    expect(spy).toHaveBeenCalledWith(r.files[0].path);
  });

  test('PDF-Datei erhält einen Link statt eines Bildes', async () => {
    const repo = createMemoryRepo();
    vi.spyOn(repo, 'fileUrl').mockResolvedValue('blob:test-pdf');
    const r = await add(repo, [new File(['x'], 'rechnung.pdf', { type: 'application/pdf' })]);
    await renderDetail(repo, r.id);
    const win = { location: { href: '' }, opener: {}, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(win as unknown as Window);
    await userEvent.click(await screen.findByRole('button', { name: 'PDF öffnen' }));
    expect(open).toHaveBeenCalledWith('', '_blank');
    await waitFor(() => expect(win.location.href).toBe('blob:test-pdf'));
    open.mockRestore();
    expect(screen.queryByRole('img', { name: /Beleg, Seite/ })).not.toBeInTheDocument();
  });

  test('admin sieht "Als geprüft markieren", member nicht', async () => {
    const repo = createMemoryRepo();
    const r = await add(repo);
    await renderDetail(repo, r.id);
    expect(await screen.findByRole('button', { name: 'Als geprüft markieren' })).toBeInTheDocument();
  });

  test('member sieht "Als geprüft markieren" nicht', async () => {
    const admin = createMemoryRepo();
    const r = await add(admin);
    await renderDetail(member(admin), r.id);
    await screen.findByRole('heading', { name: 'Beleg Nr. 1' });
    expect(screen.queryByRole('button', { name: 'Als geprüft markieren' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Prüfung zurücknehmen' })).not.toBeInTheDocument();
  });

  test('Prüfen und Zurücknehmen wechseln Status und Verlauf', async () => {
    const repo = createMemoryRepo();
    const r = await add(repo);
    await renderDetail(repo, r.id);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Als geprüft markieren' }));
    expect(await screen.findByText('geprüft')).toBeInTheDocument();
    expect(await screen.findByText(/als geprüft markiert/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Prüfung zurücknehmen' }));
    expect(await screen.findByText('ungeprüft')).toBeInTheDocument();
    expect(await screen.findByText(/Prüfung zurückgenommen/)).toBeInTheDocument();
  });

  test('geprüfter Beleg: member sieht keine Bearbeiten-Schaltfläche', async () => {
    const admin = createMemoryRepo();
    const r = await add(admin);
    const p = member(admin);
    // Viktor's own receipt, then checked by an admin.
    const own = await add(p);
    await admin.setChecked(own.id, true);
    await renderDetail(p, own.id);
    await screen.findByRole('heading', { name: 'Beleg Nr. 2' });
    expect(screen.queryByRole('link', { name: 'Bearbeiten' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Löschen' })).not.toBeInTheDocument();
    expect(r.id).not.toBe(own.id);
  });

  test('member sieht Bearbeiten und Löschen nur bei eigenem ungeprüftem Beleg', async () => {
    const admin = createMemoryRepo();
    const foreign = await add(admin);
    const p = member(admin);
    const own = await add(p);
    await renderDetail(p, foreign.id);
    await screen.findByRole('heading', { name: 'Beleg Nr. 1' });
    expect(screen.queryByRole('link', { name: 'Bearbeiten' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Löschen' })).not.toBeInTheDocument();
    document.body.innerHTML = '';
    await renderDetail(p, own.id);
    expect(await screen.findByRole('link', { name: 'Bearbeiten' })).toHaveAttribute('href', `/belege/${own.id}/bearbeiten`);
    expect(screen.getByRole('button', { name: 'Löschen' })).toBeInTheDocument();
  });

  test('admin sieht Bearbeiten auch bei geprüftem Beleg', async () => {
    const repo = createMemoryRepo();
    const r = await add(repo);
    await repo.setChecked(r.id, true);
    await renderDetail(repo, r.id);
    expect(await screen.findByRole('link', { name: 'Bearbeiten' })).toBeInTheDocument();
  });

  test('Ablehnung durch das Repo (forbidden) zeigt eine übersetzte Fehlermeldung', async () => {
    const admin = createMemoryRepo();
    const p = member(admin);
    const own = await add(p);
    vi.spyOn(p, 'deleteReceipt').mockRejectedValue(new Error('forbidden'));
    await renderDetail(p, own.id);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Löschen' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Löschen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Dazu fehlt die Berechtigung.');
  });

  test('Löschen fragt in der Seite nach (kein window.confirm) und entfernt aus der Liste', async () => {
    const repo = createMemoryRepo();
    const r = await add(repo);
    const confirm = vi.spyOn(window, 'confirm');
    await renderDetail(repo, r.id);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Löschen' }));
    const panel = screen.getByRole('alertdialog');
    expect(panel).toHaveTextContent('Diesen Beleg wirklich löschen?');
    // Cancel keeps everything.
    await user.click(within(panel).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect((await repo.listReceipts())).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Löschen' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Löschen' }));
    expect(await screen.findByText('LISTE')).toBeInTheDocument();
    expect(await repo.listReceipts()).toHaveLength(0);
    expect(confirm).not.toHaveBeenCalled();
  });

  test('Verlauf zeigt wer wann was geändert hat', async () => {
    const repo = createMemoryRepo({ now: () => '2026-11-10T10:30:00.000Z' });
    const r = await add(repo);
    await repo.updateReceipt(r.id, {
      supplier: 'Bauhaus', invoiceDate: r.invoiceDate, invoiceNo: r.invoiceNo, propertyId: r.propertyId, payerId: 'payer-bernd',
      paymentDate: r.paymentDate, paymentMethod: r.paymentMethod, note: r.note, status: 'unchecked', lines: r.lines,
    });
    await renderDetail(repo, r.id);
    const history = await screen.findByRole('list', { name: 'Verlauf' });
    const items = Array.from(history.querySelectorAll(':scope > li'));
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Anna');
    expect(items[0]).toHaveTextContent('angelegt');
    expect(items[0]).toHaveTextContent('10.11.2026');
    expect(items[1]).toHaveTextContent('geändert');
    expect(items[1]).toHaveTextContent('Lieferant: Hornbach → Bauhaus');
    expect(items[1]).toHaveTextContent('Bezahlt von: Anna → Bernd');
  });

  test('Verlauf und "Erfasst von" nennen jeden Benutzer beim Namen', async () => {
    const admin = createMemoryRepo();
    const p = member(admin);
    const own = await add(p);
    await renderDetail(admin, own.id);
    const history = await screen.findByRole('list', { name: 'Verlauf' });
    expect(history).toHaveTextContent('Viktor');
    expect(history).not.toHaveTextContent('Anderer Benutzer');
    expect(screen.getByText('Erfasst von').nextElementSibling).toHaveTextContent('Viktor');
  });

  test('Unbekannte Benutzer-ID im Verlauf fällt auf "Anderer Benutzer" zurück', async () => {
    const repo = createMemoryRepo();
    const r = await add(repo);
    vi.spyOn(repo, 'listUsers').mockResolvedValue([]);
    await renderDetail(repo, r.id);
    expect(await screen.findByRole('list', { name: 'Verlauf' })).toHaveTextContent('Anderer Benutzer');
  });

  test('Verlauf in russischer Oberfläche übersetzt Feldnamen', async () => {
    const repo = createMemoryRepo();
    const r = await add(repo);
    await repo.updateReceipt(r.id, {
      supplier: 'Bauhaus', invoiceDate: r.invoiceDate, invoiceNo: r.invoiceNo, propertyId: r.propertyId, payerId: r.payerId,
      paymentDate: r.paymentDate, paymentMethod: r.paymentMethod, note: r.note, status: 'unchecked', lines: r.lines,
    });
    await renderDetail(repo, r.id, 'ru');
    const history = await screen.findByRole('list', { name: 'История' });
    expect(history).toHaveTextContent('Поставщик: «Hornbach» → «Bauhaus»');
    expect(history).toHaveTextContent('изменён');
  });

  test('unbekannte oder gelöschte Beleg-ID zeigt "nicht gefunden" mit Link zur Liste', async () => {
    const repo = createMemoryRepo();
    await renderDetail(repo, 'nope');
    expect(await screen.findByText('Dieser Beleg existiert nicht (mehr).')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Zurück zu den Belegen' })).toHaveAttribute('href', '/belege');
    document.body.innerHTML = '';
    const r = await add(repo);
    await repo.deleteReceipt(r.id);
    await renderDetail(repo, r.id);
    expect(await screen.findByText('Dieser Beleg existiert nicht (mehr).')).toBeInTheDocument();
  });

  test('Ladefehler wird angezeigt', async () => {
    const repo = createMemoryRepo();
    vi.spyOn(repo, 'getReceipt').mockRejectedValue(new Error('boom'));
    await renderDetail(repo, 'x');
    expect(await screen.findByRole('alert')).toHaveTextContent('Die Daten konnten nicht geladen werden.');
  });

  test('Bearbeiten öffnet das Formular mit den Werten und speichert zurück zur Ansicht', async () => {
    const repo = createMemoryRepo();
    const r = await add(repo);
    await renderDetail(repo, r.id, 'de', `/belege/${r.id}/bearbeiten`);
    const supplier = await screen.findByLabelText('Lieferant');
    expect(supplier).toHaveValue('Hornbach');
    // The receipt itself is not flagged as its own duplicate.
    expect(screen.queryByText(/Möglicher Doppelbeleg/)).not.toBeInTheDocument();
    const user = userEvent.setup();
    await user.clear(supplier);
    await user.type(supplier, 'Bauhaus');
    await user.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByRole('heading', { name: 'Beleg Nr. 1' })).toBeInTheDocument();
    await waitFor(() => expect(plain(document.body.textContent)).toContain('Bauhaus'));
    expect((await repo.getReceipt(r.id)).supplier).toBe('Bauhaus');
  });

  test('Bearbeiten-Seite ohne Berechtigung zeigt Hinweis statt Formular', async () => {
    const admin = createMemoryRepo();
    const r = await add(admin);
    await renderDetail(member(admin), r.id, 'de', `/belege/${r.id}/bearbeiten`);
    expect(await screen.findByText('Dieser Beleg kann nicht bearbeitet werden.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Lieferant')).not.toBeInTheDocument();
  });
});

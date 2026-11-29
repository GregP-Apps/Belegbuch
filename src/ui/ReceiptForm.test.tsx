import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createMemoryRepo } from '../data/memoryRepo';
import type { Repo } from '../data/repo';
import type { Extracted } from '../domain/extract';
import type { Receipt, ReceiptInput } from '../domain/types';
import { initI18n } from '../i18n';
import { RepoProvider } from './RepoContext';
import ReceiptForm, { type Recognition } from './ReceiptForm';

const plain = (s: string | null) => (s ?? '').replace(/ /g, ' ');

const RECOGNISED: Extracted = {
  supplier: 'Baumarkt Huber',
  invoiceDate: '2026-03-14',
  invoiceNo: 'R-1001',
  lines: [{ taxRate: 20, netCents: 23867, taxCents: 4773, grossCents: 28640 }],
  grossTotalCents: 28640,
};

interface Options {
  repo?: Repo;
  mode?: 'create' | 'edit';
  initial?: Receipt;
  files?: File[];
  recognition?: Recognition;
  defaults?: { propertyId?: string; payerId?: string };
  onSaved?: (r: Receipt) => void;
}

async function renderForm(o: Options = {}) {
  const repo = o.repo ?? createMemoryRepo();
  const user = (await repo.currentUser())!;
  const onSaved = o.onSaved ?? vi.fn();
  render(
    <MemoryRouter>
      <RepoProvider repo={repo} user={user} onUserChange={() => {}}>
        <ReceiptForm mode={o.mode ?? 'create'} initial={o.initial} files={o.files ?? []}
          recognition={o.recognition} defaults={o.defaults} onSaved={onSaved} />
      </RepoProvider>
    </MemoryRouter>,
  );
  await screen.findByLabelText('Lieferant');
  return { repo, onSaved };
}

async function fillRequired(opts: { supplier?: string; date?: string; gross?: string } = {}) {
  await userEvent.click(screen.getByRole('radio', { name: /Stadtwohnung/ }));
  await userEvent.click(screen.getByRole('radio', { name: 'Viktor' }));
  if (opts.supplier) await userEvent.type(screen.getByLabelText('Lieferant'), opts.supplier);
  await userEvent.type(screen.getByLabelText('Rechnungsdatum'), opts.date ?? '2026-03-14');
  await userEvent.type(screen.getByLabelText('Brutto'), opts.gross ?? '286,40');
  await userEvent.selectOptions(screen.getByLabelText('Kategorie'), 'Instandhaltung');
}

const saveButton = () => screen.getByRole('button', { name: 'Speichern' });

function input(over: Partial<ReceiptInput> = {}): ReceiptInput {
  return {
    supplier: 'Baumarkt Huber', invoiceDate: '2026-03-14', invoiceNo: '', propertyId: 'prop-stadt',
    payerId: 'payer-viktor', paymentDate: '2026-03-14', paymentMethod: '', note: '', status: 'unchecked',
    lines: [{ netCents: 23867, taxRate: 20, taxCents: 4773, grossCents: 28640, categoryId: 'cat-4' }],
    ...over,
  };
}

beforeEach(() => initI18n('de'));

describe('ReceiptForm', () => {
  test('erkannte Werte erscheinen als Vorschlag und sind änderbar', async () => {
    await renderForm({ recognition: { status: 'done', fields: RECOGNISED } });
    const supplier = screen.getByLabelText('Lieferant');
    await waitFor(() => expect(supplier).toHaveValue('Baumarkt Huber'));
    expect(screen.getByLabelText('Rechnungsdatum')).toHaveValue('2026-03-14');
    expect(screen.getByLabelText('Rechnungsnummer')).toHaveValue('R-1001');
    expect(screen.getByLabelText('Brutto')).toHaveValue('286,40');
    expect(screen.getByLabelText('Steuersatz')).toHaveValue('20');
    expect(screen.getAllByText('Vorschlag').length).toBeGreaterThanOrEqual(5);
    const supplierField = supplier.closest('.field') as HTMLElement;
    expect(within(supplierField).getByText('Vorschlag')).toBeInTheDocument();

    await userEvent.type(supplier, ' GmbH');
    expect(supplier).toHaveValue('Baumarkt Huber GmbH');
    expect(within(supplierField).queryByText('Vorschlag')).not.toBeInTheDocument();
    // Other fields stay marked until touched.
    const dateField = screen.getByLabelText('Rechnungsdatum').closest('.field') as HTMLElement;
    expect(within(dateField).getByText('Vorschlag')).toBeInTheDocument();
    // Focus and leave also clears the mark.
    await userEvent.click(screen.getByLabelText('Rechnungsdatum'));
    await userEvent.tab();
    expect(within(dateField).queryByText('Vorschlag')).not.toBeInTheDocument();
  });

  test('erkannte Werte werden nie ohne Speichern-Klick abgelegt', async () => {
    const { repo } = await renderForm({ recognition: { status: 'done', fields: RECOGNISED } });
    await waitFor(() => expect(screen.getByLabelText('Lieferant')).toHaveValue('Baumarkt Huber'));
    expect(await repo.listReceipts()).toHaveLength(0);
  });

  test('ohne Erkennungsergebnis lässt sich der Beleg komplett von Hand speichern', async () => {
    const { repo, onSaved } = await renderForm({ recognition: { status: 'failed' } });
    expect(screen.getByText(/Erkennung nicht möglich/)).toBeInTheDocument();
    await fillRequired({ supplier: 'Bäckerei Mayer' });
    await userEvent.click(saveButton());
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const [saved] = await repo.listReceipts();
    expect(saved.supplier).toBe('Bäckerei Mayer');
    expect(saved.lines[0]).toMatchObject({ grossCents: 28640, taxRate: 20, categoryId: 'cat-4' });
  });

  test('erkennung ohne Treffer meldet das in einer Zeile', async () => {
    await renderForm({
      recognition: { status: 'done', fields: { supplier: null, invoiceDate: null, invoiceNo: null, lines: [], grossTotalCents: null } },
    });
    expect(screen.getByText(/nichts erkannt/i)).toBeInTheDocument();
    expect(screen.queryByText('Vorschlag')).not.toBeInTheDocument();
  });

  test('Brutto 286,40 und 20 % ergibt Netto 238,67 und USt 47,73', async () => {
    await renderForm();
    await userEvent.type(screen.getByLabelText('Brutto'), '286,40');
    expect(screen.getByLabelText('Steuersatz')).toHaveValue('20');
    expect(screen.getByLabelText('Netto')).toHaveValue('238,67');
    expect(screen.getByLabelText('USt')).toHaveValue('47,73');
  });

  test('Beträge werden mit Punkt und Tausendertrennung gelesen; unlesbares zeigt einen Hinweis', async () => {
    await renderForm();
    const gross = screen.getByLabelText('Brutto');
    await userEvent.type(gross, '1.234,56');
    expect(screen.getByLabelText('Netto')).toHaveValue('1.028,80');
    await userEvent.clear(gross);
    await userEvent.type(gross, '286.40');
    expect(screen.getByLabelText('USt')).toHaveValue('47,73');
    await userEvent.clear(gross);
    await userEvent.type(gross, 'abc');
    expect(screen.getByText(/Betrag nicht lesbar/)).toBeInTheDocument();
    expect(gross).toHaveAttribute('aria-invalid', 'true');
  });

  test('Abweichung Netto+USt≠Brutto zeigt Warnung, Speichern bleibt möglich', async () => {
    await renderForm();
    await fillRequired();
    expect(screen.queryByText(/ergeben nicht den Brutto-Betrag/)).not.toBeInTheDocument();
    const net = screen.getByLabelText('Netto');
    await userEvent.clear(net);
    await userEvent.type(net, '200,00');
    expect(screen.getByText(/ergeben nicht den Brutto-Betrag/)).toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });

  test('ohne Liegenschaft oder Zahler ist Speichern gesperrt und sagt warum', async () => {
    await renderForm();
    await userEvent.type(screen.getByLabelText('Rechnungsdatum'), '2026-03-14');
    await userEvent.type(screen.getByLabelText('Brutto'), '10,00');
    await userEvent.selectOptions(screen.getByLabelText('Kategorie'), 'Sonstiges');
    expect(saveButton()).toBeDisabled();
    const reason = screen.getByText(/Zum Speichern fehlt noch/);
    expect(reason.textContent).toContain('Liegenschaft');
    expect(reason.textContent).toContain('Bezahlt von');
    await userEvent.click(screen.getByRole('radio', { name: /Stadtwohnung/ }));
    expect(saveButton()).toBeDisabled();
    expect(screen.getByText(/Zum Speichern fehlt noch/).textContent).not.toContain('Liegenschaft');
    await userEvent.click(screen.getByRole('radio', { name: 'Anna' }));
    expect(saveButton()).toBeEnabled();
    expect(screen.queryByText(/Zum Speichern fehlt noch/)).not.toBeInTheDocument();
  });

  test('Liegenschaft und Zahler sind Radio-Schaltflächen nur mit aktiven Einträgen', async () => {
    const repo = createMemoryRepo();
    const payers = await repo.listPayers();
    await repo.savePayer({ ...payers[2], active: false });
    await renderForm({ repo });
    expect(screen.getAllByRole('radiogroup')).toHaveLength(2);
    expect(screen.getByRole('radio', { name: 'Viktor' })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Bernd' })).not.toBeInTheDocument();
  });

  test('Aufteilen: zwei Zeilen mit 20 % und 10 %, Summe wird angezeigt', async () => {
    await renderForm();
    await userEvent.type(screen.getByLabelText('Brutto'), '120,00');
    await userEvent.click(screen.getByRole('button', { name: 'Aufteilen' }));
    const gross = screen.getAllByLabelText('Brutto');
    const rate = screen.getAllByLabelText('Steuersatz');
    expect(gross).toHaveLength(2);
    await userEvent.type(gross[1], '110,00');
    await userEvent.selectOptions(rate[1], '10');
    expect(screen.getAllByLabelText('Netto').map((e) => (e as HTMLInputElement).value)).toEqual(['100,00', '100,00']);
    const sum = plain(screen.getByText(/^Summe/).textContent);
    expect(sum).toContain('Brutto 230,00 €');
    expect(sum).toContain('Netto 200,00 €');
    expect(sum).toContain('USt 30,00 €');
    await userEvent.click(screen.getByRole('button', { name: 'Zeile 2 entfernen' }));
    expect(screen.getAllByLabelText('Brutto')).toHaveLength(1);
  });

  test('bekannter Lieferant schlägt letzte Kategorie und Satz vor', async () => {
    const repo = createMemoryRepo();
    await repo.createReceipt(input({ lines: [{ netCents: 10000, taxRate: 10, taxCents: 1000, grossCents: 11000, categoryId: 'cat-5' }] }), [], 'k-1');
    await renderForm({ repo });
    await userEvent.type(screen.getByLabelText('Lieferant'), 'baumarkt huber');
    await waitFor(() => expect(screen.getByLabelText('Kategorie')).toHaveValue('cat-5'));
    expect(screen.getByLabelText('Steuersatz')).toHaveValue('10');
    const field = screen.getByLabelText('Kategorie').closest('.field') as HTMLElement;
    expect(within(field).getByText('Vorschlag')).toBeInTheDocument();
  });

  test('möglicher Doppelbeleg zeigt Hinweis mit Link, Speichern bleibt möglich', async () => {
    const repo = createMemoryRepo();
    const existing = await repo.createReceipt(input(), [], 'k-1');
    await renderForm({ repo });
    await fillRequired({ supplier: 'Baumarkt Huber' });
    expect(screen.getByText(/Möglicher Doppelbeleg/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Vorhandenen Beleg ansehen' })).toHaveAttribute('href', `/belege/${existing.id}`);
    expect(saveButton()).toBeEnabled();
  });

  test('beim Bearbeiten zählt der Beleg selbst nicht als Doppelbeleg', async () => {
    const repo = createMemoryRepo();
    const existing = await repo.createReceipt(input(), [], 'k-1');
    await renderForm({ repo, mode: 'edit', initial: existing });
    expect(screen.getByLabelText('Lieferant')).toHaveValue('Baumarkt Huber');
    expect(screen.queryByText(/Möglicher Doppelbeleg/)).not.toBeInTheDocument();
  });

  test('Doppelklick auf Speichern ruft createReceipt einmal auf', async () => {
    const repo = createMemoryRepo();
    const original = repo.createReceipt.bind(repo);
    const spy = vi.spyOn(repo, 'createReceipt').mockImplementation(async (...args) => {
      await new Promise((r) => setTimeout(r, 30));
      return original(...args);
    });
    const { onSaved } = await renderForm({ repo });
    await fillRequired();
    await userEvent.dblClick(saveButton());
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  test('schlägt createReceipt fehl, bleiben Eingaben und Foto erhalten und eine Fehlermeldung erscheint; erneutes Speichern nutzt denselben clientKey', async () => {
    const repo = createMemoryRepo();
    const spy = vi.spyOn(repo, 'createReceipt').mockRejectedValueOnce(new Error('network'));
    const photo = new File(['x'], 'beleg.jpg', { type: 'image/jpeg' });
    const { onSaved } = await renderForm({ repo, files: [photo] });
    await fillRequired({ supplier: 'Bäckerei Mayer' });
    await userEvent.click(saveButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Speichern fehlgeschlagen');
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Lieferant')).toHaveValue('Bäckerei Mayer');
    expect(screen.getByLabelText('Brutto')).toHaveValue('286,40');
    expect(saveButton()).toBeEnabled();

    await userEvent.click(saveButton());
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[1][2]).toBe(spy.mock.calls[0][2]);
    expect(spy.mock.calls[1][1]).toEqual([photo]);
    expect(await repo.listReceipts()).toHaveLength(1);
  });

  test('Zahlungsdatum folgt dem Rechnungsdatum, bis es geändert wird', async () => {
    await renderForm();
    const invoice = screen.getByLabelText('Rechnungsdatum');
    const payment = screen.getByLabelText('Zahlungsdatum');
    await userEvent.type(invoice, '2026-03-14');
    expect(payment).toHaveValue('2026-03-14');
    await userEvent.clear(payment);
    await userEvent.type(payment, '2026-03-20');
    await userEvent.clear(invoice);
    await userEvent.type(invoice, '2026-03-15');
    expect(payment).toHaveValue('2026-03-20');
  });

  test('neuer Beleg hat Status unchecked', async () => {
    const { repo, onSaved } = await renderForm();
    await fillRequired();
    await userEvent.click(saveButton());
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect((await repo.listReceipts())[0].status).toBe('unchecked');
  });

  test('ohne Datei erscheint ein Hinweis, Speichern bleibt möglich', async () => {
    await renderForm();
    expect(screen.getByText(/keine Datei angehängt/)).toBeInTheDocument();
    await fillRequired();
    expect(saveButton()).toBeEnabled();
  });

  test('Bearbeiten ruft updateReceipt auf und ändert den Beleg', async () => {
    const repo = createMemoryRepo();
    const existing = await repo.createReceipt(input(), [], 'k-1');
    const update = vi.spyOn(repo, 'updateReceipt');
    const create = vi.spyOn(repo, 'createReceipt');
    const { onSaved } = await renderForm({ repo, mode: 'edit', initial: existing });
    expect(screen.getByRole('radio', { name: /Stadtwohnung/ })).toBeChecked();
    expect(screen.getByLabelText('Brutto')).toHaveValue('286,40');
    const supplier = screen.getByLabelText('Lieferant');
    await userEvent.clear(supplier);
    await userEvent.type(supplier, 'Neu GmbH');
    await userEvent.click(saveButton());
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith(existing.id, expect.objectContaining({ supplier: 'Neu GmbH', status: 'unchecked' }));
    expect(create).not.toHaveBeenCalled();
    expect((await repo.getReceipt(existing.id)).supplier).toBe('Neu GmbH');
  });

  test('geleertes Zahlungsdatum sperrt Speichern und sagt warum', async () => {
    const { repo, onSaved } = await renderForm();
    await fillRequired();
    await userEvent.clear(screen.getByLabelText('Zahlungsdatum'));
    expect(saveButton()).toBeDisabled();
    expect(screen.getByText(/Zum Speichern fehlt noch/).textContent).toContain('Zahlungsdatum');
    await userEvent.type(screen.getByLabelText('Zahlungsdatum'), '2026-03-20');
    expect(saveButton()).toBeEnabled();
    await userEvent.click(saveButton());
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect((await repo.listReceipts())[0].paymentDate).toBe('2026-03-20');
  });

  test('bekannter Lieferant überschreibt einen erkannten Satz nicht, schlägt aber die Kategorie vor', async () => {
    const repo = createMemoryRepo();
    await repo.createReceipt(input({ lines: [{ netCents: 10000, taxRate: 20, taxCents: 2000, grossCents: 12000, categoryId: 'cat-5' }] }), [], 'k-1');
    const fields: Extracted = {
      ...RECOGNISED, lines: [{ taxRate: 10, netCents: 26036, taxCents: 2604, grossCents: 28640 }],
    };
    await renderForm({ repo, recognition: { status: 'done', fields } });
    await waitFor(() => expect(screen.getByLabelText('Kategorie')).toHaveValue('cat-5'));
    expect(screen.getByLabelText('Steuersatz')).toHaveValue('10');
    expect(screen.getByLabelText('Netto')).toHaveValue('260,36');
  });

  test('Ladefehler zeigt eine Meldung', async () => {
    const repo = createMemoryRepo();
    vi.spyOn(repo, 'listCategories').mockRejectedValue(new Error('x'));
    const user = (await repo.currentUser())!;
    render(
      <MemoryRouter>
        <RepoProvider repo={repo} user={user} onUserChange={() => {}}>
          <ReceiptForm mode="create" files={[]} onSaved={() => {}} />
        </RepoProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('konnten nicht geladen werden');
  });
  test('Entwurf bestätigen: Voreinstellung für Liegenschaft und Zahler, Speichern setzt "unchecked"', async () => {
    const repo = createMemoryRepo();
    const draft = await repo.createReceipt(input({ status: 'draft', propertyId: '', payerId: '', lines: [] }), [], 'k-d');
    const { onSaved } = await renderForm({
      repo, mode: 'edit', initial: draft, defaults: { propertyId: 'prop-stadt', payerId: 'payer-anna' },
    });
    expect(screen.getByRole('radio', { name: /Stadtwohnung/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Anna' })).toBeChecked();
    await userEvent.type(screen.getByLabelText('Brutto'), '286,40');
    await userEvent.selectOptions(screen.getByLabelText('Kategorie'), 'Instandhaltung');
    await userEvent.click(saveButton());
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect((await repo.getReceipt(draft.id)).status).toBe('unchecked');
  });

  test('eigene Werte des Belegs haben Vorrang vor der Voreinstellung', async () => {
    const repo = createMemoryRepo();
    const saved = await repo.createReceipt(input(), [], 'k-e');
    await renderForm({ repo, mode: 'edit', initial: saved, defaults: { propertyId: 'prop-land', payerId: 'payer-anna' } });
    expect(screen.getByRole('radio', { name: /Stadtwohnung/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Viktor' })).toBeChecked();
  });

  test('Ablehnung durch das Repo (forbidden) zeigt eine übersetzte Meldung', async () => {
    const repo = createMemoryRepo();
    const saved = await repo.createReceipt(input(), [], 'k-f');
    vi.spyOn(repo, 'updateReceipt').mockRejectedValue(new Error('forbidden'));
    await renderForm({ repo, mode: 'edit', initial: saved });
    await userEvent.click(saveButton());
    expect(await screen.findByText('Dazu fehlt die Berechtigung.')).toBeInTheDocument();
  });
});

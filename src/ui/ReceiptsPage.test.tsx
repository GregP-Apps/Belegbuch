import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test } from 'vitest';
import { createMemoryRepo } from '../data/memoryRepo';
import type { Repo } from '../data/repo';
import { initI18n } from '../i18n';
import type { Lang, ReceiptInput } from '../domain/types';
import { RepoProvider } from './RepoContext';
import ReceiptsPage from './ReceiptsPage';

const plain = (s: string | null) => (s ?? '').replace(/\u00a0/g, ' ');

let n = 0;
async function add(repo: Repo, o: Partial<ReceiptInput> & { gross?: number; categoryId?: string }) {
  const gross = o.gross ?? 12000;
  const net = Math.round(gross / 1.2);
  const { gross: _g, categoryId, ...rest } = o;
  return repo.createReceipt(
    {
      supplier: 'Baumarkt', invoiceDate: '2026-11-01', invoiceNo: '', propertyId: 'prop-stadt', payerId: 'payer-viktor',
      paymentDate: '2026-11-01', paymentMethod: 'card', note: '', status: 'unchecked',
      lines: [{ netCents: net, taxRate: 20, taxCents: gross - net, grossCents: gross, categoryId: categoryId ?? 'cat-4' }],
      ...rest,
    },
    [],
    `k${++n}`,
  );
}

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

const rowsOf = async () => within(await screen.findByRole('list', { name: 'Belege' })).getAllByRole('listitem');

beforeEach(() => initI18n('de'));

describe('ReceiptsPage', () => {
  test('Liste zeigt Datum, Lieferant, Brutto, Zahler, Statusmarke', async () => {
    const repo = createMemoryRepo();
    const r = await add(repo, { supplier: 'Hornbach', paymentDate: '2026-11-14', gross: 123456, payerId: 'payer-anna' });
    await renderList(repo);
    const [row] = await rowsOf();
    const text = plain(row.textContent);
    expect(text).toContain('14.11.2026');
    expect(text).toContain('Hornbach');
    expect(text).toContain('1.234,56 €');
    expect(text).toContain('Anna');
    expect(text).toContain('Stadtwohnung');
    expect(text).toContain('Nr. 1');
    expect(within(row).getByText('ungeprüft')).toBeInTheDocument();
    expect(within(row).getByRole('link')).toHaveAttribute('href', `/belege/${r.id}`);
  });

  test('Statusmarke zeigt geprüft; Entwürfe erscheinen nicht', async () => {
    const repo = createMemoryRepo();
    const a = await add(repo, { supplier: 'Geprüft GmbH' });
    await repo.setChecked(a.id, true);
    await add(repo, { supplier: 'Entwurf AG', status: 'draft' });
    await renderList(repo);
    const rows = await rowsOf();
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByText('geprüft')).toBeInTheDocument();
    expect(screen.queryByText(/Entwurf AG/)).not.toBeInTheDocument();
  });

  test('sortiert nach Zahlungsdatum absteigend, dann laufender Nummer absteigend', async () => {
    const repo = createMemoryRepo();
    await add(repo, { supplier: 'A', paymentDate: '2026-10-01' });
    await add(repo, { supplier: 'B', paymentDate: '2026-11-01' });
    await add(repo, { supplier: 'C', paymentDate: '2026-11-01' });
    await renderList(repo);
    const rows = await rowsOf();
    expect(rows.map((r) => /[ABC]/.exec(r.textContent ?? '')![0])).toEqual(['C', 'B', 'A']);
  });

  test('zeigt Anzahl und Brutto-Summe der gefilterten Liste', async () => {
    const repo = createMemoryRepo();
    await add(repo, { gross: 10000 });
    await add(repo, { gross: 2550, payerId: 'payer-anna' });
    await renderList(repo);
    await rowsOf();
    expect(screen.getByText('2 Belege')).toBeInTheDocument();
    expect(plain(screen.getByTestId('list-sum').textContent)).toContain('125,50 €');
    await userEvent.selectOptions(screen.getByLabelText('Bezahlt von'), 'payer-anna');
    await waitFor(() => expect(screen.getByText('1 Belege')).toBeInTheDocument());
    expect(plain(screen.getByTestId('list-sum').textContent)).toContain('25,50 €');
  });

  test('Filter nach Liegenschaft, Zahler, Kategorie, Zeitraum, Status und Suchtext', async () => {
    const repo = createMemoryRepo();
    await add(repo, { supplier: 'Alpha', propertyId: 'prop-stadt', payerId: 'payer-viktor', paymentDate: '2026-01-10' });
    const b = await add(repo, {
      supplier: 'Beta', propertyId: 'prop-land', payerId: 'payer-anna', paymentDate: '2026-06-10', categoryId: 'cat-8',
    });
    await repo.setChecked(b.id, true);
    await add(repo, { supplier: 'Gamma', propertyId: 'prop-stadt', payerId: 'payer-bernd', paymentDate: '2026-09-10', note: 'Fliesen' });
    await renderList(repo);
    const user = userEvent.setup();
    const suppliers = async () => (await rowsOf()).map((r) => /Alpha|Beta|Gamma/.exec(r.textContent ?? '')![0]).sort();
    expect(await suppliers()).toEqual(['Alpha', 'Beta', 'Gamma']);

    await user.selectOptions(screen.getByLabelText('Liegenschaft'), 'prop-land');
    await waitFor(async () => expect(await suppliers()).toEqual(['Beta']));
    await user.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));
    await waitFor(async () => expect(await suppliers()).toHaveLength(3));

    await user.selectOptions(screen.getByLabelText('Bezahlt von'), 'payer-bernd');
    await waitFor(async () => expect(await suppliers()).toEqual(['Gamma']));
    await user.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));

    await user.selectOptions(screen.getByLabelText('Kategorie'), 'cat-8');
    await waitFor(async () => expect(await suppliers()).toEqual(['Beta']));
    await user.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));

    await user.type(screen.getByLabelText('Zahlungsdatum von'), '2026-05-01');
    await user.type(screen.getByLabelText('Zahlungsdatum bis'), '2026-07-01');
    await waitFor(async () => expect(await suppliers()).toEqual(['Beta']));
    await user.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));

    await user.selectOptions(screen.getByLabelText('Status'), 'checked');
    await waitFor(async () => expect(await suppliers()).toEqual(['Beta']));
    await user.selectOptions(screen.getByLabelText('Status'), 'unchecked');
    await waitFor(async () => expect(await suppliers()).toEqual(['Alpha', 'Gamma']));
    await user.click(screen.getByRole('button', { name: 'Filter zurücksetzen' }));

    await user.type(screen.getByLabelText('Suche'), 'fliesen');
    await waitFor(async () => expect(await suppliers()).toEqual(['Gamma']));
  });

  test('leere Liste und keine Treffer sind verschiedene Zustände', async () => {
    const repo = createMemoryRepo();
    await renderList(repo);
    expect(await screen.findByText('Noch keine Belege erfasst.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ersten Beleg erfassen' })).toHaveAttribute('href', '/erfassen');
  });

  test('keine Treffer bei Filtern zeigt eigenen Hinweis', async () => {
    const repo = createMemoryRepo();
    await add(repo, { supplier: 'Alpha' });
    await renderList(repo);
    await rowsOf();
    await userEvent.type(screen.getByLabelText('Suche'), 'zzz');
    expect(await screen.findByText('Keine Belege für diese Filter.')).toBeInTheDocument();
    expect(screen.queryByText('Noch keine Belege erfasst.')).not.toBeInTheDocument();
  });

  test('russische Oberfläche: Texte und Datum', async () => {
    const repo = createMemoryRepo();
    await add(repo, { paymentDate: '2026-11-14' });
    await renderList(repo, 'ru');
    const rows = within(await screen.findByRole('list', { name: 'Чеки' })).getAllByRole('listitem');
    expect(plain(rows[0].textContent)).toContain('14.11.2026');
    expect(within(rows[0]).getByText('не проверен')).toBeInTheDocument();
    expect(screen.getByLabelText('Объект')).toBeInTheDocument();
  });

  test('Ladefehler wird angezeigt', async () => {
    const repo = createMemoryRepo();
    repo.listReceipts = () => Promise.reject(new Error('boom'));
    await renderList(repo);
    expect(await screen.findByRole('alert')).toHaveTextContent('Die Daten konnten nicht geladen werden.');
  });
});

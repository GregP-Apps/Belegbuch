import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test } from 'vitest';
import { createMemoryRepo } from '../data/memoryRepo';
import type { Repo } from '../data/repo';
import type { Status, User } from '../domain/types';
import de from '../i18n/de.json';
import { initI18n } from '../i18n';
import ru from '../i18n/ru.json';
import { RepoProvider } from './RepoContext';
import StatsPage from './StatsPage';

const plain = (s: string | null) => (s ?? '').replace(/ /g, ' ');

async function addReceipt(
  repo: Repo,
  o: { payerId: string; propertyId?: string; gross: number; status?: Status; date?: string; key: string; categoryId?: string },
) {
  const net = Math.round(o.gross / 1.2);
  const r = await repo.createReceipt(
    {
      supplier: 'Baumarkt', invoiceDate: o.date ?? '2025-03-01', invoiceNo: '', propertyId: o.propertyId ?? 'prop-stadt',
      payerId: o.payerId, paymentDate: o.date ?? '2025-03-01', paymentMethod: 'card', note: '', status: 'unchecked',
      lines: [{ netCents: net, taxRate: 20, taxCents: o.gross - net, grossCents: o.gross, categoryId: o.categoryId ?? 'cat-4' }],
    },
    [],
    o.key,
  );
  if (o.status === 'checked') await repo.setChecked(r.id, true);
  return r;
}

async function renderStats(repo: Repo, user?: User) {
  const u = user ?? (await repo.currentUser())!;
  render(
    <MemoryRouter>
      <RepoProvider repo={repo} user={u} onUserChange={() => {}}>
        <StatsPage />
      </RepoProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => initI18n('de'));

describe('StatsPage', () => {
  test('Statistik zeigt je Liegenschaft die Summe je Zahler', async () => {
    const repo = createMemoryRepo();
    await addReceipt(repo, { payerId: 'payer-viktor', gross: 120000, key: 'a' });
    await addReceipt(repo, { payerId: 'payer-anna', gross: 30000, key: 'b' });
    await renderStats(repo);
    const block = await screen.findByRole('region', { name: /Stadtwohnung/ });
    const viktor = within(block).getByText('Viktor').closest('li')!;
    expect(plain(viktor.textContent)).toContain('1.200,00 €');
    const anna = within(block).getByText('Anna').closest('li')!;
    expect(plain(anna.textContent)).toContain('300,00 €');
    expect(plain(block.textContent)).toContain('1.500,00 €');
  });

  test('Gesamt zeigt die Summe je Zahler über alle Liegenschaften', async () => {
    const repo = createMemoryRepo();
    await addReceipt(repo, { payerId: 'payer-viktor', gross: 120000, key: 'a' });
    await addReceipt(repo, { payerId: 'payer-viktor', gross: 10000, propertyId: 'prop-land', key: 'b' });
    await addReceipt(repo, { payerId: 'payer-anna', gross: 30000, propertyId: 'prop-land', key: 'c' });
    await renderStats(repo);
    const overall = await screen.findByRole('region', { name: 'Alle Liegenschaften' });
    expect(within(overall).getByText('Bezahlt von')).toBeInTheDocument();
    expect(plain(within(overall).getByText('Viktor').closest('li')!.textContent)).toContain('1.300,00 €');
    expect(plain(within(overall).getByText('Anna').closest('li')!.textContent)).toContain('300,00 €');
    expect(plain(overall.textContent)).toContain('1.600,00 €');
  });

  test('Umschalter Netto ändert die Summen', async () => {
    const repo = createMemoryRepo();
    await addReceipt(repo, { payerId: 'payer-viktor', gross: 120000, key: 'a' });
    await renderStats(repo);
    const block = await screen.findByRole('region', { name: /Stadtwohnung/ });
    expect(plain(block.textContent)).toContain('1.200,00 €');
    await userEvent.selectOptions(screen.getByLabelText('Betrag'), 'net');
    expect(plain(block.textContent)).toContain('1.000,00 €');
    expect(plain(block.textContent)).not.toContain('1.200,00 €');
  });

  test('Hinweis nennt Anzahl ungeprüfter Belege', async () => {
    const repo = createMemoryRepo();
    await addReceipt(repo, { payerId: 'payer-viktor', gross: 10000, key: 'a' });
    await addReceipt(repo, { payerId: 'payer-viktor', gross: 20000, key: 'b' });
    await addReceipt(repo, { payerId: 'payer-anna', gross: 50000, key: 'c', status: 'checked' });
    await renderStats(repo);
    expect(await screen.findByText('Ungeprüfte Belege im Zeitraum: 2')).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText('Nur geprüfte Belege'));
    const block = screen.getByRole('region', { name: /Stadtwohnung/ });
    expect(plain(block.textContent)).toContain('500,00 €');
    expect(plain(block.textContent)).not.toContain('800,00 €');
    expect(screen.getByText('Ungeprüfte Belege im Zeitraum: 2')).toBeInTheDocument();
  });

  test('Zeitraum und Aufschlüsselung nach Kategorie und Jahr', async () => {
    const repo = createMemoryRepo();
    await addReceipt(repo, { payerId: 'payer-viktor', gross: 10000, key: 'a', date: '2024-05-01', categoryId: 'cat-4' });
    await addReceipt(repo, { payerId: 'payer-viktor', gross: 20000, key: 'b', date: '2025-05-01', categoryId: 'cat-5' });
    await renderStats(repo);
    const cats = await screen.findByRole('region', { name: 'Nach Kategorie' });
    expect(plain(within(cats).getByText('Instandhaltung').closest('li')!.textContent)).toContain('100,00 €');
    expect(plain(within(cats).getByText('Möbel').closest('li')!.textContent)).toContain('200,00 €');
    const years = screen.getByRole('region', { name: 'Nach Jahr' });
    expect(plain(within(years).getByText('2024').closest('li')!.textContent)).toContain('100,00 €');
    await userEvent.selectOptions(screen.getByLabelText('Zeitraum'), '2025');
    expect(within(screen.getByRole('region', { name: 'Nach Jahr' })).queryByText('2024')).not.toBeInTheDocument();
    expect(plain(screen.getByRole('region', { name: /Stadtwohnung/ }).textContent)).toContain('200,00 €');
  });

  test('Kategorienamen erscheinen in der Sprache des Benutzers', async () => {
    initI18n('ru');
    const repo = createMemoryRepo({ signedInAs: 'u-viktor' });
    await addReceipt(repo, { payerId: 'payer-viktor', gross: 10000, key: 'a' });
    await renderStats(repo);
    expect(await screen.findByText('Текущий ремонт')).toBeInTheDocument();
    expect(screen.queryByText('Instandhaltung')).not.toBeInTheDocument();
  });

  test('Entwürfe zählen nicht', async () => {
    const repo = createMemoryRepo();
    await repo.createReceipt(
      {
        supplier: '', invoiceDate: '', invoiceNo: '', propertyId: '', payerId: '', paymentDate: '2025-01-01',
        paymentMethod: '', note: '', status: 'draft',
        lines: [{ netCents: 100, taxRate: 0, taxCents: 0, grossCents: 100, categoryId: 'cat-4' }],
      },
      [],
      'draft',
    );
    await renderStats(repo);
    expect(await screen.findByText(/sobald Belege erfasst sind/)).toBeInTheDocument();
  });

  test('Leerzustand erklärt die Seite und verlinkt zum Erfassen', async () => {
    await renderStats(createMemoryRepo());
    const link = await screen.findByRole('link', { name: 'Ersten Beleg erfassen' });
    expect(link).toHaveAttribute('href', '/erfassen');
    expect(screen.getByText(/sobald Belege erfasst sind/)).toBeInTheDocument();
  });

  test('Seite enthält kein Wort aus [schuld, saldo, ausgleich, долг]', async () => {
    const repo = createMemoryRepo();
    await addReceipt(repo, { payerId: 'payer-viktor', gross: 120000, key: 'a' });
    await renderStats(repo);
    await screen.findByRole('region', { name: /Stadtwohnung/ });
    const text = (document.body.textContent ?? '').toLowerCase();
    const values = JSON.stringify([de, ru]).toLowerCase();
    for (const word of ['schuld', 'saldo', 'ausgleich', 'долг']) {
      expect(text).not.toContain(word);
      expect(values).not.toContain(word);
    }
  });
});

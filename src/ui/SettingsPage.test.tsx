import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import App from '../App';
import { createMemoryRepo } from '../data/memoryRepo';
import type { Repo } from '../data/repo';
import { initI18n } from '../i18n';
import { RepoProvider } from './RepoContext';
import SettingsPage from './SettingsPage';

async function renderSettings(repo: Repo) {
  const user = (await repo.currentUser())!;
  return render(
    <MemoryRouter>
      <RepoProvider repo={repo} user={user} onUserChange={() => {}}>
        <SettingsPage />
      </RepoProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => initI18n('de'));

describe('SettingsPage', () => {
  test('member sieht in Einstellungen nur Sprache, admin auch Kategorien/Zahler/Liegenschaften/Steuersätze', async () => {
    const { unmount } = await renderSettings(createMemoryRepo({ signedInAs: 'u-viktor' }));
    expect(await screen.findByLabelText('Sprache')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abmelden' })).toBeInTheDocument();
    for (const name of ['Kategorien', 'Zahler', 'Liegenschaften', 'Steuersätze']) {
      expect(screen.queryByRole('heading', { name })).not.toBeInTheDocument();
    }
    unmount();

    await renderSettings(createMemoryRepo());
    expect(await screen.findByRole('heading', { name: 'Kategorien' })).toBeInTheDocument();
    for (const name of ['Zahler', 'Liegenschaften', 'Steuersätze']) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    }
    expect(screen.getByLabelText('Sprache')).toBeInTheDocument();
  });

  test('admin trägt Buchungsklasse "7200" bei Instandhaltung ein, sie bleibt nach Neuladen', async () => {
    const repo = createMemoryRepo();
    const first = await renderSettings(repo);
    await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten: Instandhaltung' }));
    const field = screen.getByLabelText('Nummer / Buchungsklasse');
    await userEvent.type(field, '7200');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    first.unmount();

    await renderSettings(repo);
    const row = (await screen.findByText('Instandhaltung')).closest('li')!;
    expect(row.textContent).toContain('7200');
    expect((await repo.listCategories()).find((c) => c.nameDe === 'Instandhaltung')?.bookingClass).toBe('7200');
  });

  test('Kategorie ohne russischen Namen lässt sich nicht speichern', async () => {
    const repo = createMemoryRepo();
    const spy = vi.spyOn(repo, 'saveCategory');
    await renderSettings(repo);
    await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten: Instandhaltung' }));
    await userEvent.clear(screen.getByLabelText('Name (Russisch)'));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    const input = screen.getByLabelText('Name (Russisch)');
    expect(await screen.findByRole('alert')).toHaveTextContent('Bitte beide Namen angeben (Deutsch und Russisch).');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(spy).not.toHaveBeenCalled();
  });

  test('admin legt eine neue Kategorie an und pflegt Zahler, Liegenschaft und Steuersätze', async () => {
    const repo = createMemoryRepo();
    await renderSettings(repo);

    await userEvent.click(await screen.findByRole('button', { name: 'Kategorie hinzufügen' }));
    await userEvent.type(screen.getByLabelText('Name (Deutsch)'), 'Garten');
    await userEvent.type(screen.getByLabelText('Name (Russisch)'), 'Сад');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Garten')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Zahler hinzufügen' }));
    await userEvent.type(screen.getByLabelText('Name'), 'Olga');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Olga')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten: Stadtwohnung' }));
    await userEvent.type(screen.getByLabelText('Adresse'), 'Musterstraße 1');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await screen.findByText(/Musterstraße 1$/);
    expect((await repo.listProperties()).find((p) => p.id === 'prop-stadt')?.address).toBe('Musterstraße 1');

    const rates = screen.getByLabelText('Steuersätze in Prozent, durch Komma getrennt');
    await userEvent.clear(rates);
    await userEvent.type(rates, '20, 10, 0');
    await userEvent.click(screen.getByRole('button', { name: 'Steuersätze speichern' }));
    await vi.waitFor(async () => expect(await repo.listTaxRates()).toEqual([20, 10, 0]));
  });

  test('ungültige Steuersätze zeigen einen Fehler und werden nicht gespeichert', async () => {
    const repo = createMemoryRepo();
    await renderSettings(repo);
    const rates = await screen.findByLabelText('Steuersätze in Prozent, durch Komma getrennt');
    await userEvent.clear(rates);
    await userEvent.type(rates, '20, abc');
    await userEvent.click(screen.getByRole('button', { name: 'Steuersätze speichern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Bitte Zahlen zwischen 0 und 100 angeben, durch Komma getrennt.');
    expect(await repo.listTaxRates()).toEqual([20, 13, 10, 0]);
  });

  test('Sprachwechsel auf ru stellt Navigation sofort um und ruft repo.setLang', async () => {
    const repo = createMemoryRepo();
    const spy = vi.spyOn(repo, 'setLang');
    render(
      <MemoryRouter initialEntries={['/einstellungen']}>
        <App repo={repo} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('link', { name: 'Statistik' })).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Sprache'), 'ru');
    expect(await screen.findByRole('link', { name: 'Статистика' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Statistik' })).not.toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith('ru');
    expect((await repo.currentUser())?.lang).toBe('ru');
  });

  test('Abmelden führt zur Anmeldung', async () => {
    const repo = createMemoryRepo();
    render(
      <MemoryRouter initialEntries={['/einstellungen']}>
        <App repo={repo} />
      </MemoryRouter>,
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Abmelden' }));
    expect(await screen.findByRole('button', { name: 'Anmelden' })).toBeInTheDocument();
    expect(await repo.currentUser()).toBeNull();
    expect(within(document.body).queryByRole('link', { name: 'Statistik' })).not.toBeInTheDocument();
  });

  test('Ladefehler einer Liste wird als Hinweis angezeigt', async () => {
    const repo = createMemoryRepo();
    vi.spyOn(repo, 'listCategories').mockRejectedValue(new Error('boom'));
    await renderSettings(repo);
    const section = (await screen.findByRole('heading', { name: 'Kategorien' })).closest('section')!;
    expect(await within(section).findByRole('alert')).toHaveTextContent('Die Daten konnten nicht geladen werden.');
  });

  test('Ladefehler bei Steuersätzen wird als Hinweis angezeigt', async () => {
    const repo = createMemoryRepo();
    vi.spyOn(repo, 'listTaxRates').mockRejectedValue(new Error('boom'));
    await renderSettings(repo);
    const section = (await screen.findByRole('heading', { name: 'Steuersätze' })).closest('section')!;
    expect(await within(section).findByRole('alert')).toHaveTextContent('Die Daten konnten nicht geladen werden.');
  });

  test('fehlgeschlagenes Abmelden zeigt einen Fehler', async () => {
    const repo = createMemoryRepo();
    vi.spyOn(repo, 'signOut').mockRejectedValue(new Error('boom'));
    await renderSettings(repo);
    await userEvent.click(await screen.findByRole('button', { name: 'Abmelden' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('fehlgeschlagen');
    expect(await repo.currentUser()).not.toBeNull();
  });
});

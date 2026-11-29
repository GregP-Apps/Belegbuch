import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test } from 'vitest';
import App from './App';
import { createMemoryRepo } from './data/memoryRepo';
import { initI18n, LANG_STORAGE_KEY } from './i18n';

function renderApp(opts: { signedInAs?: string; path?: string; lang?: 'de' | 'ru' } = {}) {
  const repo = createMemoryRepo({ signedInAs: opts.signedInAs });
  render(
    <MemoryRouter initialEntries={[opts.path ?? '/']}>
      <App repo={repo} lang={opts.lang} />
    </MemoryRouter>,
  );
  return repo;
}

describe('App', () => {
  test('Sprache folgt dem angemeldeten Benutzer (ru)', async () => {
    renderApp({ signedInAs: 'u-viktor' });
    expect(await screen.findByRole('link', { name: 'Статистика' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Statistik' })).not.toBeInTheDocument();
  });

  test('de zeigt die Navigation auf Deutsch', async () => {
    renderApp({ signedInAs: 'u-anna' });
    expect(await screen.findByRole('link', { name: 'Statistik' })).toBeInTheDocument();
    for (const name of ['Belege', 'Erfassen', 'Dokumente', 'Einstellungen']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    }
  });

  test('Belegliste ist erreichbar', async () => {
    renderApp({ path: '/belege' });
    expect(await screen.findByRole('heading', { name: 'Belege' })).toBeInTheDocument();
    expect(await screen.findByText('Noch keine Belege erfasst.')).toBeInTheDocument();
  });

  test('unbekannte Beleg-ID zeigt den Nicht-gefunden-Zustand', async () => {
    renderApp({ path: '/belege/42' });
    expect(await screen.findByText('Dieser Beleg existiert nicht (mehr).')).toBeInTheDocument();
  });

  test('/stapel ist erreichbar', async () => {
    renderApp({ signedInAs: 'u-viktor', path: '/stapel' });
    expect(await screen.findByRole('heading', { name: 'Пакетная загрузка' })).toBeInTheDocument();
  });

  test('ohne Anmeldung führt jede Route zu /anmelden', async () => {
    renderApp({ signedInAs: '', path: '/belege', lang: 'ru' });
    expect(await screen.findByRole('heading', { name: 'Вход' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Чеки' })).not.toBeInTheDocument();
  });

  test('Anmelden führt zur Startseite mit Statistik', async () => {
    const repo = renderApp({ signedInAs: '', path: '/einstellungen' });
    await userEvent.type(await screen.findByLabelText('E-Mail'), 'viktor@example.test');
    await userEvent.type(screen.getByLabelText('Passwort'), 'geheim');
    await userEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    expect(await screen.findByRole('heading', { name: 'Статистика' })).toBeInTheDocument();
    expect((await repo.currentUser())?.name).toBe('Viktor');
  });

  test('falsche Anmeldung zeigt einen Fehler', async () => {
    renderApp({ signedInAs: '' });
    await userEvent.type(await screen.findByLabelText('E-Mail'), 'niemand@example.org');
    await userEvent.type(screen.getByLabelText('Passwort'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Anmeldung fehlgeschlagen');
  });
});

describe('language before sign-in', () => {
  test('the login page switches to Russian and back', async () => {
    renderApp({ signedInAs: '', path: '/anmelden' });
    await userEvent.click(await screen.findByRole('button', { name: 'Русский' }));
    expect(await screen.findByLabelText('Пароль')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Русский' })).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.lang).toBe('ru');
    expect(document.title).toBe('Книга чеков');
    await userEvent.click(screen.getByRole('button', { name: 'Deutsch' }));
    expect(await screen.findByLabelText('Passwort')).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('de');
  });

  test('without a lang prop the app keeps the language chosen at start-up', async () => {
    initI18n('ru');
    renderApp({ signedInAs: '', path: '/anmelden' });
    expect(await screen.findByLabelText('Пароль')).toBeInTheDocument();
  });

  test('signing in switches to the profile language and remembers it', async () => {
    renderApp({ signedInAs: '', path: '/anmelden' });
    await userEvent.type(await screen.findByLabelText('E-Mail'), 'viktor@example.test');
    await userEvent.type(screen.getByLabelText('Passwort'), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
    expect(await screen.findByRole('link', { name: 'Статистика' })).toBeInTheDocument();
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('ru');
  });
});

describe('App without a configured backend', () => {
  test('uses the in-memory demo and says so (de)', async () => {
    render(<MemoryRouter initialEntries={['/anmelden']}><App /></MemoryRouter>);
    expect(await screen.findByRole('note')).toHaveTextContent('Demo – Daten werden nicht gespeichert');
  });

  test('the banner is Russian when the language is ru', async () => {
    render(<MemoryRouter initialEntries={['/anmelden']}><App lang="ru" /></MemoryRouter>);
    expect(await screen.findByRole('note')).toHaveTextContent('Демо – данные не сохраняются');
  });

  test('an explicitly given repo shows no banner', async () => {
    renderApp({ signedInAs: 'u-anna' });
    await screen.findByRole('link', { name: 'Statistik' });
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });
});

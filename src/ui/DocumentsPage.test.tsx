import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createMemoryRepo } from '../data/memoryRepo';
import type { Repo } from '../data/repo';
import type { Doc, Lang } from '../domain/types';
import { initI18n } from '../i18n';
import DocumentsPage from './DocumentsPage';
import { RepoProvider } from './RepoContext';

const pdf = (name = 'Mietvertrag Stadtwohnung 2026.pdf') => new File(['x'], name, { type: 'application/pdf' });

async function addDoc(repo: Repo, extra: Partial<Doc> = {}, file = pdf()) {
  const { id: _i, file: _f, ...base } = {
    id: '', file: undefined, propertyId: 'prop-stadt', title: 'Vertrag', kind: 'lease' as const,
    date: '2026-01-05', note: '', ...extra,
  };
  return repo.saveDoc(base as Omit<Doc, 'id' | 'file'>, file);
}

async function renderPage(repo: Repo, lang: Lang = 'de') {
  initI18n(lang);
  const user = (await repo.currentUser())!;
  render(
    <MemoryRouter>
      <RepoProvider repo={repo} user={{ ...user, lang }} onUserChange={() => {}}>
        <DocumentsPage />
      </RepoProvider>
    </MemoryRouter>,
  );
}

const member = (repo: Repo) => createMemoryRepo({ shareWith: repo, signedInAs: 'u-viktor' });

beforeEach(() => {
  initI18n('de');
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:doc-url');
});
afterEach(() => vi.restoreAllMocks());

async function upload(file: File, title?: string, kind = 'Mietvertrag') {
  const user = userEvent.setup();
  await user.upload(await screen.findByLabelText('Datei'), file);
  if (title !== undefined) {
    const t = screen.getByLabelText('Titel');
    await user.clear(t);
    if (title) await user.type(t, title);
  }
  if (kind) await user.selectOptions(screen.getByLabelText('Art'), kind);
  return user;
}

describe('DocumentsPage', () => {
  test('wählt standardmäßig die erste Liegenschaft und lässt wechseln', async () => {
    const repo = createMemoryRepo();
    await addDoc(repo, { title: 'Stadtvertrag' });
    await addDoc(repo, { propertyId: 'prop-land', title: 'Landhaus-Plan', kind: 'plan' });
    await renderPage(repo);
    expect(await screen.findByText('Stadtvertrag')).toBeInTheDocument();
    expect(screen.queryByText('Landhaus-Plan')).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Landhaus/ }));
    expect(await screen.findByText('Landhaus-Plan')).toBeInTheDocument();
    expect(screen.queryByText('Stadtvertrag')).toBeNull();
  });

  test('zeigt nur aktive Liegenschaften zur Auswahl', async () => {
    const repo = createMemoryRepo();
    const p = (await repo.listProperties()).find((x) => x.id === 'prop-land')!;
    await repo.saveProperty({ ...p, active: false });
    await renderPage(repo);
    await screen.findByText(/Noch keine Dokumente/);
    expect(screen.queryByRole('button', { name: /Landhaus/ })).toBeNull();
  });

  test('gruppiert nach Art in fester Reihenfolge, leere Gruppen fehlen, Arten sind übersetzt', async () => {
    const repo = createMemoryRepo();
    await addDoc(repo, { title: 'A', kind: 'other' });
    await addDoc(repo, { title: 'B', kind: 'lease' });
    await addDoc(repo, { title: 'C', kind: 'insurance' });
    await addDoc(repo, { title: 'D', kind: 'authority' });
    await renderPage(repo);
    await screen.findByText('A');
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    const groups = headings.filter((h) => ['Mietvertrag', 'Kaufvertrag', 'Behörde / Baubewilligung', 'Pläne', 'Versicherung', 'Sonstiges'].includes(h ?? ''));
    expect(groups).toEqual(['Mietvertrag', 'Behörde / Baubewilligung', 'Versicherung', 'Sonstiges']);
  });

  test('Arten erscheinen auf Russisch übersetzt', async () => {
    const repo = createMemoryRepo();
    await addDoc(repo, { kind: 'purchase' });
    await renderPage(repo, 'ru');
    expect(await screen.findByRole('heading', { level: 2, name: 'Договор купли-продажи' })).toBeInTheDocument();
  });

  test('neueste zuerst innerhalb einer Gruppe; Eintrag zeigt Titel, Datum dd.mm.yyyy, Notiz', async () => {
    const repo = createMemoryRepo();
    await addDoc(repo, { title: 'Alt', date: '2025-03-01' });
    await addDoc(repo, { title: 'Neu', date: '2026-11-14', note: 'Nachtrag 1' });
    await renderPage(repo);
    await screen.findByText('Neu');
    const items = screen.getAllByRole('listitem').map((li) => li.textContent ?? '');
    expect(items[0]).toContain('Neu');
    expect(items[0]).toContain('14.11.2026');
    expect(items[0]).toContain('Nachtrag 1');
    expect(items[1]).toContain('Alt');
    expect(items[1]).toContain('01.03.2025');
  });

  test('Leerzustand je Liegenschaft nennt, was hierher gehört', async () => {
    const repo = createMemoryRepo();
    await renderPage(repo);
    expect(await screen.findByText(/Noch keine Dokumente.*Mietverträge/)).toBeInTheDocument();
  });

  test('Öffnen holt die signierte URL erst beim Klick und öffnet sie in neuem Tab', async () => {
    const repo = createMemoryRepo();
    const d = await addDoc(repo);
    const spy = vi.spyOn(repo, 'fileUrl').mockResolvedValue('https://signed.example/doc');
    const win = { location: { href: '' }, opener: {}, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(win as unknown as Window);
    await renderPage(repo);
    const button = await screen.findByRole('button', { name: 'Öffnen' });
    expect(spy).not.toHaveBeenCalled();
    await userEvent.click(button);
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(spy).toHaveBeenCalledWith(d.file.path);
    await waitFor(() => expect(win.location.href).toBe('https://signed.example/doc'));
    open.mockRestore();
  });

  test('Hochladen mit Titel/Art/Datum erscheint unter der gewählten Liegenschaft', async () => {
    const repo = createMemoryRepo();
    await renderPage(repo);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /Landhaus/ }));
    await user.upload(screen.getByLabelText('Datei'), pdf('Plan EG.pdf'));
    await user.selectOptions(screen.getByLabelText('Art'), 'Pläne');
    const date = screen.getByLabelText('Datum');
    await user.clear(date);
    await user.type(date, '2026-02-03');
    await user.type(screen.getByLabelText(/^Notiz/), 'Erdgeschoss');
    await user.click(screen.getByRole('button', { name: 'Hochladen' }));
    const item = (await screen.findByText('Plan EG')).closest('li')!;
    expect(item.textContent).toContain('03.02.2026');
    expect(item.textContent).toContain('Erdgeschoss');
    const saved = await repo.listDocs('prop-land');
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ title: 'Plan EG', kind: 'plan', date: '2026-02-03', note: 'Erdgeschoss' });
    expect(await repo.listDocs('prop-stadt')).toHaveLength(0);
  });

  test('Titel wird aus dem Dateinamen ohne Endung vorbelegt und ist änderbar; Datum ist heute', async () => {
    const repo = createMemoryRepo();
    await renderPage(repo);
    const user = await upload(pdf('Mietvertrag Stadtwohnung 2026.pdf'), undefined, '');
    expect(screen.getByLabelText('Titel')).toHaveValue('Mietvertrag Stadtwohnung 2026');
    const today = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    expect(screen.getByLabelText('Datum')).toHaveValue(`${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`);
    await user.type(screen.getByLabelText('Titel'), ' (final)');
    expect(screen.getByLabelText('Titel')).toHaveValue('Mietvertrag Stadtwohnung 2026 (final)');
  });

  test('Datei-Auswahl akzeptiert PDF und Bilder', async () => {
    const repo = createMemoryRepo();
    await renderPage(repo);
    expect(await screen.findByLabelText('Datei')).toHaveAttribute('accept', 'application/pdf,image/*');
  });

  test('Speichern ist gesperrt, solange Pflichtangaben fehlen, und nennt, was fehlt', async () => {
    const repo = createMemoryRepo();
    await renderPage(repo);
    const save = await screen.findByRole('button', { name: 'Hochladen' });
    expect(save).toBeDisabled();
    expect(screen.getByText(/Es fehlt noch: Datei, Titel, Art/)).toBeInTheDocument();
    const user = await upload(pdf(), '', '');
    expect(save).toBeDisabled();
    expect(screen.getByText(/Es fehlt noch: Titel, Art/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Titel'), 'X');
    expect(screen.getByText(/Es fehlt noch: Art/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Art'), 'Sonstiges');
    expect(save).toBeEnabled();
    expect(screen.queryByText(/Es fehlt noch/)).toBeNull();
  });

  test('Titel nur aus Leerzeichen zählt als fehlend', async () => {
    const repo = createMemoryRepo();
    await renderPage(repo);
    const user = await upload(pdf(), '', 'Sonstiges');
    await user.type(screen.getByLabelText('Titel'), '   ');
    expect(screen.getByRole('button', { name: 'Hochladen' })).toBeDisabled();
  });

  test('Speichern ist während des Speicherns gesperrt', async () => {
    const repo = createMemoryRepo();
    let release!: () => void;
    const orig = repo.saveDoc.bind(repo);
    vi.spyOn(repo, 'saveDoc').mockImplementation((d, f) => new Promise((res, rej) => { release = () => orig(d, f).then(res, rej); }));
    await renderPage(repo);
    const user = await upload(pdf(), 'T');
    await user.click(screen.getByRole('button', { name: 'Hochladen' }));
    expect(await screen.findByRole('button', { name: 'Wird gespeichert …' })).toBeDisabled();
    release();
    await screen.findByText('T');
    expect(screen.getByRole('button', { name: 'Hochladen' })).toBeDisabled();
  });

  test('Fehler beim Speichern: Eingaben bleiben, übersetzte Meldung mit role=alert', async () => {
    const repo = createMemoryRepo();
    vi.spyOn(repo, 'saveDoc').mockRejectedValue(new Error('boom'));
    await renderPage(repo);
    const user = await upload(pdf(), 'Mein Titel', 'Versicherung');
    await user.type(screen.getByLabelText(/^Notiz/), 'wichtig');
    await user.click(screen.getByRole('button', { name: 'Hochladen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Hochladen fehlgeschlagen');
    expect(screen.getByLabelText('Titel')).toHaveValue('Mein Titel');
    expect(screen.getByLabelText('Art')).toHaveValue('insurance');
    expect(screen.getByLabelText(/^Notiz/)).toHaveValue('wichtig');
    expect(screen.getByRole('button', { name: 'Hochladen' })).toBeEnabled();
  });

  test('nach Erfolg wird das Formular zurückgesetzt', async () => {
    const repo = createMemoryRepo();
    await renderPage(repo);
    const user = await upload(pdf(), 'Neu', 'Sonstiges');
    await user.type(screen.getByLabelText(/^Notiz/), 'n');
    await user.click(screen.getByRole('button', { name: 'Hochladen' }));
    await screen.findByText('Neu');
    expect(screen.getByLabelText('Titel')).toHaveValue('');
    expect(screen.getByLabelText('Art')).toHaveValue('');
    expect(screen.getByLabelText(/^Notiz/)).toHaveValue('');
    expect((screen.getByLabelText('Datei') as HTMLInputElement).value).toBe('');
  });

  test('Dateien über 25 MB werden vor dem Hochladen abgewiesen', async () => {
    const repo = createMemoryRepo();
    const spy = vi.spyOn(repo, 'saveDoc');
    await renderPage(repo);
    const big = pdf('gross.pdf');
    Object.defineProperty(big, 'size', { value: 25 * 1024 * 1024 + 1 });
    const user = userEvent.setup();
    await user.upload(await screen.findByLabelText('Datei'), big);
    expect(await screen.findByRole('alert')).toHaveTextContent('25 MB');
    expect(screen.getByRole('button', { name: 'Hochladen' })).toBeDisabled();
    expect(screen.getByLabelText('Titel')).toHaveValue('');
    expect(spy).not.toHaveBeenCalled();
  });

  test('genau 25 MB sind erlaubt', async () => {
    const repo = createMemoryRepo();
    await renderPage(repo);
    const ok = pdf('grenze.pdf');
    Object.defineProperty(ok, 'size', { value: 25 * 1024 * 1024 });
    await upload(ok, undefined, 'Sonstiges');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Hochladen' })).toBeEnabled();
  });

  test('Löschen nur für admin', async () => {
    const repo = createMemoryRepo();
    await addDoc(repo, { title: 'Vertrag X' });
    await renderPage(member(repo));
    await screen.findByText('Vertrag X');
    expect(screen.queryByRole('button', { name: 'Löschen' })).toBeNull();
  });

  test('Admin löscht nach Rückfrage; Abbrechen löscht nicht', async () => {
    const repo = createMemoryRepo();
    await addDoc(repo, { title: 'Vertrag X' });
    await renderPage(repo);
    await screen.findByText('Vertrag X');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Löschen' }));
    const dialog = screen.getByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Nein, behalten' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(await repo.listDocs('prop-stadt')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Löschen' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Ja, löschen' }));
    await waitFor(() => expect(screen.queryByText('Vertrag X')).toBeNull());
    expect(await repo.listDocs('prop-stadt')).toHaveLength(0);
  });

  test('Ablehnung beim Löschen zeigt übersetzte Meldung und behält das Dokument', async () => {
    const repo = createMemoryRepo();
    await addDoc(repo, { title: 'Vertrag X' });
    vi.spyOn(repo, 'deleteDoc').mockRejectedValue(new Error('forbidden'));
    await renderPage(repo);
    await screen.findByText('Vertrag X');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Löschen' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Ja, löschen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Keine Berechtigung');
    expect(screen.getByText('Vertrag X')).toBeInTheDocument();
  });

  test('Ladefehler zeigt die übersetzte Meldung', async () => {
    const repo = createMemoryRepo();
    vi.spyOn(repo, 'listDocs').mockRejectedValue(new Error('x'));
    await renderPage(repo);
    expect(await screen.findByRole('alert')).toHaveTextContent('Die Daten konnten nicht geladen werden.');
  });
});

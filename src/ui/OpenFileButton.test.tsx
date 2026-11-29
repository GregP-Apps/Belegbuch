import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createMemoryRepo } from '../data/memoryRepo';
import type { Repo } from '../data/repo';
import { initI18n } from '../i18n';
import OpenFileButton from './OpenFileButton';
import { RepoProvider } from './RepoContext';

async function renderButton(repo: Repo) {
  const user = (await repo.currentUser())!;
  render(
    <RepoProvider repo={repo} user={user} onUserChange={() => {}}>
      <OpenFileButton path="documents/d-1.pdf" label="PDF öffnen" />
    </RepoProvider>,
  );
  return screen.getByRole('button', { name: 'PDF öffnen' });
}

const fakeWindow = () => ({ location: { href: '' }, opener: {} as unknown, close: vi.fn() });

beforeEach(() => initI18n('de'));
afterEach(() => vi.restoreAllMocks());

describe('OpenFileButton', () => {
  test('signs the URL only when activated, into a window opened synchronously', async () => {
    const repo = createMemoryRepo();
    let resolve: (u: string) => void = () => {};
    const sign = vi.spyOn(repo, 'fileUrl').mockImplementation(() => new Promise((r) => { resolve = r; }));
    const win = fakeWindow();
    const open = vi.spyOn(window, 'open').mockReturnValue(win as unknown as Window);
    const button = await renderButton(repo);
    expect(sign).not.toHaveBeenCalled();
    await userEvent.click(button);
    // opened inside the click (before the signing finished), so no pop-up blocker steps in
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(sign).toHaveBeenCalledWith('documents/d-1.pdf');
    expect(win.location.href).toBe('');
    resolve('https://signed.example/fresh');
    await waitFor(() => expect(win.location.href).toBe('https://signed.example/fresh'));
    expect(win.opener).toBeNull();
    expect(win.close).not.toHaveBeenCalled();
  });

  test('a fresh URL is signed on every activation', async () => {
    const repo = createMemoryRepo();
    const sign = vi.spyOn(repo, 'fileUrl').mockResolvedValue('https://signed.example/x');
    vi.spyOn(window, 'open').mockImplementation(() => fakeWindow() as unknown as Window);
    const button = await renderButton(repo);
    await userEvent.click(button);
    await userEvent.click(button);
    await waitFor(() => expect(sign).toHaveBeenCalledTimes(2));
  });

  test('works from the keyboard', async () => {
    const repo = createMemoryRepo();
    vi.spyOn(repo, 'fileUrl').mockResolvedValue('https://signed.example/x');
    const win = fakeWindow();
    vi.spyOn(window, 'open').mockReturnValue(win as unknown as Window);
    const button = await renderButton(repo);
    button.focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(win.location.href).toBe('https://signed.example/x'));
  });

  test('on failure the window is closed and a translated error is shown', async () => {
    const repo = createMemoryRepo();
    vi.spyOn(repo, 'fileUrl').mockRejectedValue(new Error('not_found'));
    const win = fakeWindow();
    vi.spyOn(window, 'open').mockReturnValue(win as unknown as Window);
    await userEvent.click(await renderButton(repo));
    expect(await screen.findByRole('alert')).toHaveTextContent('Die Datei konnte nicht geöffnet werden.');
    expect(win.close).toHaveBeenCalled();
  });

  test('when the browser blocks the new window, the signed URL opens afterwards', async () => {
    const repo = createMemoryRepo();
    vi.spyOn(repo, 'fileUrl').mockResolvedValue('https://signed.example/x');
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await userEvent.click(await renderButton(repo));
    await waitFor(() => expect(open).toHaveBeenLastCalledWith('https://signed.example/x', '_blank', 'noopener'));
  });
});

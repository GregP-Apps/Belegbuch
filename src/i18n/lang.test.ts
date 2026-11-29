import { afterEach, describe, expect, test, vi } from 'vitest';
import { initI18n, LANG_STORAGE_KEY, resolveInitialLang } from './index';

const storageWith = (value: string | null) => ({ getItem: vi.fn(() => value), setItem: vi.fn() });
const throwingStorage = () => ({
  getItem: vi.fn(() => { throw new Error('blocked'); }),
  setItem: vi.fn(() => { throw new Error('blocked'); }),
});

describe('resolveInitialLang', () => {
  test('a remembered language wins over the browser language', () => {
    expect(resolveInitialLang(storageWith('ru'), 'de-AT')).toBe('ru');
    expect(resolveInitialLang(storageWith('de'), 'ru-RU')).toBe('de');
  });

  test('without a remembered language: Russian for a Russian browser, else German', () => {
    expect(resolveInitialLang(storageWith(null), 'ru-RU')).toBe('ru');
    expect(resolveInitialLang(storageWith(null), 'ru')).toBe('ru');
    expect(resolveInitialLang(storageWith(null), 'RU')).toBe('ru');
    expect(resolveInitialLang(storageWith(null), 'de-AT')).toBe('de');
    expect(resolveInitialLang(storageWith(null), 'en-US')).toBe('de');
    expect(resolveInitialLang(storageWith(null), '')).toBe('de');
  });

  test('an unknown remembered value is ignored', () => {
    expect(resolveInitialLang(storageWith('fr'), 'ru-RU')).toBe('ru');
  });

  test('works without storage, and when storage throws', () => {
    expect(resolveInitialLang(null, 'ru-RU')).toBe('ru');
    expect(resolveInitialLang(throwingStorage(), 'ru-RU')).toBe('ru');
  });
});

describe('language changes', () => {
  afterEach(() => { vi.restoreAllMocks(); initI18n('de'); });

  test('set the document language and title, and are remembered', () => {
    initI18n('ru');
    expect(document.documentElement.lang).toBe('ru');
    expect(document.title).toBe('Книга чеков');
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('ru');
    initI18n('de');
    expect(document.documentElement.lang).toBe('de');
    expect(document.title).toBe('Belegbuch');
    expect(localStorage.getItem(LANG_STORAGE_KEY)).toBe('de');
  });

  test('still switch when storage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    expect(() => initI18n('ru')).not.toThrow();
    expect(document.documentElement.lang).toBe('ru');
  });
});

import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import type { Lang } from '../domain/types';
import de from './de.json';
import ru from './ru.json';

export type { Lang };

/** localStorage key of the last language shown (a convenience; the app works without storage). */
export const LANG_STORAGE_KEY = 'belegbuch.lang';

type LangStorage = Pick<Storage, 'getItem' | 'setItem'>;

function browserStorage(): LangStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Language to show before anybody is signed in: the one remembered from the last visit; without one,
 * Russian for a Russian browser, else German.
 */
export function resolveInitialLang(
  storage: LangStorage | null = browserStorage(),
  browserLang: string = globalThis.navigator?.language ?? '',
): Lang {
  try {
    const stored = storage?.getItem(LANG_STORAGE_KEY);
    if (stored === 'de' || stored === 'ru') return stored;
  } catch {
    // storage blocked: fall back to the browser language
  }
  return browserLang.toLowerCase().startsWith('ru') ? 'ru' : 'de';
}

function onLanguageChanged(lang: string): void {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
    document.title = i18n.t('app.name');
  }
  try {
    browserStorage()?.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // not remembered; nothing else depends on it
  }
}

/**
 * Initialises i18next once; later calls only switch the active language. Every switch also sets the
 * document language and title and remembers the language for the next visit.
 */
export function initI18n(lang: Lang): void {
  if (i18n.isInitialized) {
    if (i18n.language !== lang) void i18n.changeLanguage(lang);
    return;
  }
  i18n.on('languageChanged', onLanguageChanged);
  void i18n.use(initReactI18next).init({
    resources: { de: { translation: de }, ru: { translation: ru } },
    lng: lang,
    fallbackLng: 'de',
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  onLanguageChanged(lang); // idempotent; covers an init that fires no change event
}

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Category, Lang, Payer, Property } from '../domain/types';
import { initI18n } from '../i18n';
import { useRepo, useUser, useUserChange } from './RepoContext';
import './forms.css';

/** Loads a list once and offers a reload after saving. */
function useList<T>(load: () => Promise<T[]>): [T[], () => void, boolean] {
  const [items, setItems] = useState<T[]>([]);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    load().then(
      (list) => { if (!cancelled) { setItems(list); setFailed(false); } },
      () => { if (!cancelled) setFailed(true); },
    );
    return () => { cancelled = true; };
  }, [load, tick]);
  return [items, () => setTick((n) => n + 1), failed];
}

function LoadFailed() {
  const { t } = useTranslation();
  return <p role="alert" className="error">{t('common.loadFailed')}</p>;
}

function TextField(props: {
  id: string; label: string; value: string; onChange: (v: string) => void;
  invalid?: boolean; describedBy?: string; type?: 'text' | 'number';
}) {
  return (
    <div className="field">
      <label htmlFor={props.id}>{props.label}</label>
      <input id={props.id} type={props.type ?? 'text'} value={props.value}
        aria-invalid={props.invalid ? 'true' : undefined} aria-describedby={props.invalid ? props.describedBy : undefined}
        onChange={(e) => props.onChange(e.target.value)} />
    </div>
  );
}

function ActiveField({ id, checked, onChange }: { id: string; checked: boolean; onChange: (v: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <div className="field field-inline">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <label htmlFor={id}>{t('common.active')}</label>
    </div>
  );
}

/** Form frame: inline error, save and cancel buttons. `error` is an i18n key. */
function EditForm(props: { id: string; error: string | null; onSubmit: () => void; onCancel: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); props.onSubmit(); }} noValidate className="panel">
      {props.children}
      {props.error && <p role="alert" id={`${props.id}-error`} className="error">{t(props.error)}</p>}
      <div className="actions">
        <button type="submit" className="primary">{t('common.save')}</button>
        <button type="button" onClick={props.onCancel}>{t('common.cancel')}</button>
      </div>
    </form>
  );
}

function EditButton({ name, onClick }: { name: string; onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <button type="button" aria-label={t('settings.editItem', { name })} onClick={onClick}>{t('settings.edit')}</button>
  );
}

/** Runs a save, reporting a failure as an i18n key; resolves true on success. */
async function attempt(save: () => Promise<unknown>, setError: (k: string | null) => void): Promise<boolean> {
  try {
    await save();
    setError(null);
    return true;
  } catch {
    setError('common.saveFailed');
    return false;
  }
}

function LanguagePanel() {
  const { t } = useTranslation();
  const repo = useRepo();
  const user = useUser();
  const onUserChange = useUserChange();
  const [error, setError] = useState<string | null>(null);

  async function changeLang(lang: Lang) {
    const previous = user.lang;
    initI18n(lang);
    try {
      await repo.setLang(lang);
      setError(null);
      onUserChange({ ...user, lang });
    } catch {
      initI18n(previous);
      setError('common.saveFailed');
    }
  }

  async function signOut() {
    try {
      await repo.signOut();
      onUserChange(null);
    } catch {
      setError('common.saveFailed');
    }
  }

  return (
    <section className="panel" aria-labelledby="settings-language-title">
      <h2 id="settings-language-title">{t('settings.account')}</h2>
      <div className="field">
        <label htmlFor="settings-language">{t('settings.language')}</label>
        <select id="settings-language" value={user.lang} onChange={(e) => void changeLang(e.target.value as Lang)}>
          <option value="de">{t('settings.languageDe')}</option>
          <option value="ru">{t('settings.languageRu')}</option>
        </select>
      </div>
      {error && <p role="alert" className="error">{t(error)}</p>}
      <button type="button" onClick={() => void signOut()}>{t('settings.signOut')}</button>
    </section>
  );
}

interface CategoryDraft { id?: string; nameDe: string; nameRu: string; bookingClass: string; active: boolean; sort: string }

function CategoriesPanel() {
  const { t } = useTranslation();
  const repo = useRepo();
  const load = useCallback(() => repo.listCategories(), [repo]);
  const [items, reload, loadFailed] = useList<Category>(load);
  const [draft, setDraft] = useState<CategoryDraft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const open = (c?: Category) => {
    setError(null);
    setDraft(c
      ? { ...c, sort: String(c.sort) }
      : { nameDe: '', nameRu: '', bookingClass: '', active: true, sort: String(Math.max(0, ...items.map((i) => i.sort)) + 1) });
  };

  async function submit() {
    if (!draft) return;
    if (!draft.nameDe.trim() || !draft.nameRu.trim()) {
      setError('settings.categories.namesRequired');
      return;
    }
    const sort = Number(draft.sort);
    const ok = await attempt(() => repo.saveCategory({
      ...(draft.id ? { id: draft.id } : {}),
      nameDe: draft.nameDe.trim(), nameRu: draft.nameRu.trim(), bookingClass: draft.bookingClass.trim(),
      active: draft.active, sort: Number.isFinite(sort) ? sort : 0,
    }), setError);
    if (ok) { setDraft(null); reload(); }
  }

  const patch = (p: Partial<CategoryDraft>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const showError = error === 'settings.categories.namesRequired';

  return (
    <section aria-labelledby="settings-categories-title" className="panel">
      <h2 id="settings-categories-title">{t('settings.categories.title')}</h2>
      {loadFailed && <LoadFailed />}
      {draft && (
        <EditForm id="category" error={error} onSubmit={() => void submit()} onCancel={() => setDraft(null)}>
          <TextField id="category-name-de" label={t('settings.categories.nameDe')} value={draft.nameDe}
            onChange={(v) => patch({ nameDe: v })} invalid={showError && !draft.nameDe.trim()} describedBy="category-error" />
          <TextField id="category-name-ru" label={t('settings.categories.nameRu')} value={draft.nameRu}
            onChange={(v) => patch({ nameRu: v })} invalid={showError && !draft.nameRu.trim()} describedBy="category-error" />
          <TextField id="category-booking-class" label={t('settings.categories.bookingClass')} value={draft.bookingClass}
            onChange={(v) => patch({ bookingClass: v })} />
          <TextField id="category-sort" label={t('settings.sort')} type="number" value={draft.sort}
            onChange={(v) => patch({ sort: v })} />
          <ActiveField id="category-active" checked={draft.active} onChange={(v) => patch({ active: v })} />
        </EditForm>
      )}
      <ul className="rows">
        {items.map((c) => (
          <li key={c.id}>
            <span className="row-main">
              <strong>{c.nameDe}</strong> <span className="muted">{c.nameRu}</span>
              {c.bookingClass && <> <span>{c.bookingClass}</span></>}
              {!c.active && <> <span className="muted">({t('settings.inactive')})</span></>}
            </span>
            <EditButton name={c.nameDe} onClick={() => open(c)} />
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => open()}>{t('settings.categories.add')}</button>
    </section>
  );
}

interface NamedDraft { id?: string; name: string; address?: string; active: boolean }

/** Payers (name, active) and properties (name, address, active) share one editor. */
function NamedPanel(props: { kind: 'payers' | 'properties' }) {
  const { t } = useTranslation();
  const repo = useRepo();
  const withAddress = props.kind === 'properties';
  const load = useCallback(
    (): Promise<(Payer | Property)[]> => (withAddress ? repo.listProperties() : repo.listPayers()),
    [repo, withAddress],
  );
  const [items, reload, loadFailed] = useList<Payer | Property>(load);
  const [draft, setDraft] = useState<NamedDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const idBase = props.kind === 'payers' ? 'payer' : 'property';

  const open = (item?: Payer | Property) => {
    setError(null);
    setDraft(item
      ? { id: item.id, name: item.name, active: item.active, ...(withAddress ? { address: (item as Property).address } : {}) }
      : { name: '', active: true, ...(withAddress ? { address: '' } : {}) });
  };

  async function submit() {
    if (!draft) return;
    if (!draft.name.trim()) { setError('settings.nameRequired'); return; }
    const base = { ...(draft.id ? { id: draft.id } : {}), name: draft.name.trim(), active: draft.active };
    const ok = await attempt(
      () => (withAddress
        ? repo.saveProperty({ ...base, address: (draft.address ?? '').trim() })
        : repo.savePayer(base)),
      setError,
    );
    if (ok) { setDraft(null); reload(); }
  }

  const patch = (p: Partial<NamedDraft>) => setDraft((d) => (d ? { ...d, ...p } : d));

  return (
    <section aria-labelledby={`settings-${idBase}-title`} className="panel">
      <h2 id={`settings-${idBase}-title`}>{t(`settings.${props.kind}.title`)}</h2>
      {loadFailed && <LoadFailed />}
      {draft && (
        <EditForm id={idBase} error={error} onSubmit={() => void submit()} onCancel={() => setDraft(null)}>
          <TextField id={`${idBase}-name`} label={t('settings.name')} value={draft.name}
            onChange={(v) => patch({ name: v })} invalid={error === 'settings.nameRequired'} describedBy={`${idBase}-error`} />
          {withAddress && (
            <TextField id={`${idBase}-address`} label={t('settings.address')} value={draft.address ?? ''}
              onChange={(v) => patch({ address: v })} />
          )}
          <ActiveField id={`${idBase}-active`} checked={draft.active} onChange={(v) => patch({ active: v })} />
        </EditForm>
      )}
      <ul className="rows">
        {items.map((item) => (
          <li key={item.id}>
            <span className="row-main">
              <strong>{item.name}</strong>
              {withAddress && (item as Property).address && <> <span className="muted">{(item as Property).address}</span></>}
              {!item.active && <> <span className="muted">({t('settings.inactive')})</span></>}
            </span>
            <EditButton name={item.name} onClick={() => open(item)} />
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => open()}>{t(`settings.${props.kind}.add`)}</button>
    </section>
  );
}

function parseRates(text: string): number[] | null {
  const parts = text.split(/[,;\s]+/).filter(Boolean);
  const rates = parts.map(Number);
  if (rates.length === 0 || rates.some((r) => !Number.isFinite(r) || r < 0 || r > 100)) return null;
  return [...new Set(rates)];
}

function TaxRatesPanel() {
  const { t } = useTranslation();
  const repo = useRepo();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    repo.listTaxRates().then(
      (r) => { if (!cancelled) setText(r.join(', ')); },
      () => { if (!cancelled) setLoadFailed(true); },
    );
    return () => { cancelled = true; };
  }, [repo]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    const rates = parseRates(text ?? '');
    if (!rates) { setError('settings.taxRates.invalid'); return; }
    if (await attempt(() => repo.saveTaxRates(rates), setError)) {
      setText(rates.join(', '));
      setSaved(true);
    }
  }

  return (
    <section aria-labelledby="settings-tax-title" className="panel">
      <h2 id="settings-tax-title">{t('settings.taxRates.title')}</h2>
      {loadFailed && <LoadFailed />}
      {text !== null && (
        <form onSubmit={(e) => void submit(e)} noValidate>
          <TextField id="tax-rates" label={t('settings.taxRates.label')} value={text}
            onChange={(v) => { setText(v); setSaved(false); }}
            invalid={error === 'settings.taxRates.invalid'} describedBy="tax-rates-error" />
          {error && <p role="alert" id="tax-rates-error" className="error">{t(error)}</p>}
          {saved && <p role="status">{t('settings.taxRates.saved')}</p>}
          <button type="submit" className="primary">{t('settings.taxRates.save')}</button>
        </form>
      )}
    </section>
  );
}

export default function SettingsPage() {
  const { t } = useTranslation();
  const user = useUser();
  return (
    <>
      <h1>{t('nav.settings')}</h1>
      <LanguagePanel />
      {user.role === 'admin' && (
        <>
          <CategoriesPanel />
          <NamedPanel kind="payers" />
          <NamedPanel kind="properties" />
          <TaxRatesPanel />
        </>
      )}
    </>
  );
}

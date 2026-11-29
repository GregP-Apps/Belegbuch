import { useTranslation } from 'react-i18next';
import type { Category, Lang, Payer, Property, ReceiptFilter } from '../domain/types';

export const EMPTY_FILTER: ReceiptFilter = {};

interface Props {
  filter: ReceiptFilter;
  payers: Payer[];
  properties: Property[];
  categories: Category[];
  lang: Lang;
  onChange: (next: ReceiptFilter) => void;
}

/** Filter controls for the receipt list; an empty value clears that filter. */
export default function ReceiptFilters({ filter, payers, properties, categories, lang, onChange }: Props) {
  const { t } = useTranslation();
  const set = <K extends keyof ReceiptFilter>(key: K, value: string) => {
    const next = { ...filter };
    if (value === '') delete next[key];
    else (next as Record<string, string>)[key] = value;
    onChange(next);
  };
  const select = (key: 'propertyId' | 'payerId' | 'categoryId' | 'status', label: string, options: { id: string; name: string }[]) => (
    <div className="field">
      <label htmlFor={`rl-${key}`}>{label}</label>
      <select id={`rl-${key}`} value={filter[key] ?? ''} onChange={(e) => set(key, e.target.value)}>
        <option value="">{t('list.all')}</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </div>
  );
  const date = (key: 'from' | 'to', label: string) => (
    <div className="field">
      <label htmlFor={`rl-${key}`}>{label}</label>
      <input id={`rl-${key}`} type="date" value={filter[key] ?? ''} onChange={(e) => set(key, e.target.value)} />
    </div>
  );
  return (
    <section className="panel filters" aria-label={t('list.filters')}>
      {select('propertyId', t('list.property'), properties)}
      {select('payerId', t('list.payer'), payers)}
      {select('categoryId', t('list.category'), categories.map((c) => ({ id: c.id, name: lang === 'ru' ? c.nameRu : c.nameDe })))}
      {select('status', t('list.status'), [
        { id: 'unchecked', name: t('status.unchecked') }, { id: 'checked', name: t('status.checked') },
      ])}
      {date('from', t('list.from'))}
      {date('to', t('list.to'))}
      <div className="field">
        <label htmlFor="rl-text">{t('list.search')}</label>
        <input id="rl-text" type="text" value={filter.text ?? ''} placeholder={t('list.searchHint')}
          onChange={(e) => set('text', e.target.value)} />
      </div>
      <div className="actions">
        <button type="button" onClick={() => onChange(EMPTY_FILTER)}>{t('list.reset')}</button>
      </div>
    </section>
  );
}

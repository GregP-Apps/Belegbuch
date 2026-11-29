import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { computeStats } from '../domain/stats';
import { formatCents } from '../domain/money';
import type { Category, Cents, Payer, Property, Receipt, StatsOptions, Totals } from '../domain/types';
import { useRepo, useUser } from './RepoContext';
import './forms.css';

interface Data { receipts: Receipt[]; payers: Payer[]; properties: Property[]; categories: Category[] }

function AmountRow({ label, cents, share, lang }: { label: string; cents: Cents; share?: number; lang: 'de' | 'ru' }) {
  return (
    <li>
      <span className="row-main">{label}</span>
      <span className="amount">{formatCents(cents, lang)}</span>
      {share !== undefined && (
        <span className="bar" aria-hidden="true"><span style={{ width: `${share}%` }} /></span>
      )}
    </li>
  );
}

const share = (part: Cents, total: Cents) => (total > 0 ? Math.max(0, Math.min(100, Math.round((part / total) * 100))) : 0);
const byAmountDesc = (map: Record<string, Cents>) => Object.entries(map).sort((a, b) => b[1] - a[1]);

export default function StatsPage() {
  const { t } = useTranslation();
  const repo = useRepo();
  const { lang } = useUser();
  const [data, setData] = useState<Data | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [year, setYear] = useState('all');
  const [basis, setBasis] = useState<StatsOptions['basis']>('gross');
  const [onlyChecked, setOnlyChecked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([repo.listReceipts(), repo.listPayers(), repo.listProperties(), repo.listCategories()]).then(
      ([receipts, payers, properties, categories]) => {
        if (!cancelled) setData({ receipts, payers, properties, categories });
      },
      () => { if (!cancelled) setLoadFailed(true); },
    );
    return () => { cancelled = true; };
  }, [repo]);

  const counted = useMemo(() => (data?.receipts ?? []).filter((r) => r.status !== 'draft'), [data]);
  const years = useMemo(
    () => [...new Set(counted.map((r) => r.paymentDate.slice(0, 4)).filter(Boolean))].sort().reverse(),
    [counted],
  );
  const stats = useMemo(
    () => computeStats(counted, {
      basis, onlyChecked,
      from: year === 'all' ? undefined : `${year}-01-01`,
      to: year === 'all' ? undefined : `${year}-12-31`,
    }),
    [counted, basis, onlyChecked, year],
  );

  if (loadFailed) return <><h1>{t('nav.stats')}</h1><p role="alert" className="error">{t('common.loadFailed')}</p></>;
  if (!data) return <><h1>{t('nav.stats')}</h1><p role="status">{t('common.loading')}</p></>;

  if (counted.length === 0) {
    return (
      <>
        <h1>{t('nav.stats')}</h1>
        <div className="panel">
          <p>{t('stats.empty')}</p>
          <Link to="/erfassen" className="button primary">{t('stats.emptyLink')}</Link>
        </div>
      </>
    );
  }

  const payerName = (id: string) => data.payers.find((p) => p.id === id)?.name ?? id;
  const categoryName = (id: string) => {
    const c = data.categories.find((x) => x.id === id);
    return c ? (lang === 'ru' ? c.nameRu : c.nameDe) : id;
  };
  const propertyIds = Object.keys(stats.byProperty).sort((a, b) => {
    const ia = data.properties.findIndex((p) => p.id === a);
    const ib = data.properties.findIndex((p) => p.id === b);
    return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib);
  });
  const propertyName = (id: string) => data.properties.find((p) => p.id === id)?.name ?? id;

  /** Total and sum per payer: the same block for each property and for all of them. */
  const totalsBlock = (headingId: string, heading: string, totals: Totals) => (
    <section key={headingId} className="panel" aria-labelledby={headingId}>
      <h2 id={headingId}>{heading}</h2>
      <p><strong>{t('stats.total')}: </strong><span className="amount">{formatCents(totals.total, lang)}</span></p>
      <h3 className="muted">{t('stats.paidBy')}</h3>
      <ul className="rows">
        {byAmountDesc(totals.byPayer).map(([payerId, cents]) => (
          <AmountRow key={payerId} label={payerName(payerId)} cents={cents} lang={lang} share={share(cents, totals.total)} />
        ))}
      </ul>
    </section>
  );

  return (
    <>
      <h1>{t('nav.stats')}</h1>
      <div className="panel filters">
        <div className="field">
          <label htmlFor="stats-period">{t('stats.period')}</label>
          <select id="stats-period" value={year} onChange={(e) => setYear(e.target.value)}>
            <option value="all">{t('stats.periodAll')}</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="stats-basis">{t('stats.basis')}</label>
          <select id="stats-basis" value={basis} onChange={(e) => setBasis(e.target.value as StatsOptions['basis'])}>
            <option value="gross">{t('stats.gross')}</option>
            <option value="net">{t('stats.net')}</option>
          </select>
        </div>
        <div className="field field-inline">
          <input id="stats-only-checked" type="checkbox" checked={onlyChecked}
            onChange={(e) => setOnlyChecked(e.target.checked)} />
          <label htmlFor="stats-only-checked">{t('stats.onlyChecked')}</label>
        </div>
      </div>

      {stats.uncheckedCount > 0 && (
        <p role="status">
          <span>{t('stats.uncheckedHint', { n: stats.uncheckedCount })}</span>{' '}
          <span className="muted">{t(onlyChecked ? 'stats.uncheckedExcluded' : 'stats.uncheckedIncluded')}</span>
        </p>
      )}

      {stats.receiptCount === 0 ? (
        <p>{t('stats.noMatch')}</p>
      ) : (
        <>
          {propertyIds.map((id) => totalsBlock(`stats-prop-${id}`, propertyName(id), stats.byProperty[id]))}

          {totalsBlock('stats-overall', t('stats.overall'), stats.all)}

          <section className="panel" aria-labelledby="stats-categories">
            <h2 id="stats-categories">{t('stats.byCategory')}</h2>
            <ul className="rows">
              {byAmountDesc(stats.all.byCategory).map(([id, cents]) => (
                <AmountRow key={id} label={categoryName(id)} cents={cents} lang={lang} share={share(cents, stats.all.total)} />
              ))}
            </ul>
          </section>

          <section className="panel" aria-labelledby="stats-years">
            <h2 id="stats-years">{t('stats.byYear')}</h2>
            <ul className="rows">
              {Object.entries(stats.all.byYear).sort((a, b) => b[0].localeCompare(a[0])).map(([y, cents]) => (
                <AmountRow key={y} label={y} cents={cents} lang={lang} share={share(cents, stats.all.total)} />
              ))}
            </ul>
          </section>
        </>
      )}
    </>
  );
}

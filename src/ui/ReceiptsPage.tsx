import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { formatCents, sumLines } from '../domain/money';
import type { Category, Payer, Property, Receipt, ReceiptFilter } from '../domain/types';
import ExportButtons from './ExportButtons';
import { formatDate } from './formatDate';
import ReceiptFilters, { EMPTY_FILTER } from './ReceiptFilters';
import { useRepo, useUser } from './RepoContext';
import './forms.css';
import './receiptList.css';

interface Lookups { payers: Payer[]; properties: Property[]; categories: Category[] }

const grossOf = (r: Receipt) => sumLines(r.lines).grossCents;
const newestFirst = (a: Receipt, b: Receipt) =>
  b.paymentDate.localeCompare(a.paymentDate) || b.seqNo - a.seqNo;

export default function ReceiptsPage() {
  const { t } = useTranslation();
  const repo = useRepo();
  const { lang } = useUser();
  const [lookups, setLookups] = useState<Lookups | null>(null);
  const [filter, setFilter] = useState<ReceiptFilter>(EMPTY_FILTER);
  const [receipts, setReceipts] = useState<Receipt[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([repo.listPayers(), repo.listProperties(), repo.listCategories()]).then(
      ([payers, properties, categories]) => { if (!cancelled) setLookups({ payers, properties, categories }); },
      () => { if (!cancelled) setFailed(true); },
    );
    return () => { cancelled = true; };
  }, [repo]);

  useEffect(() => {
    let cancelled = false;
    repo.listReceipts(filter).then(
      (list) => { if (!cancelled) setReceipts(list.filter((r) => r.status !== 'draft').sort(newestFirst)); },
      () => { if (!cancelled) setFailed(true); },
    );
    return () => { cancelled = true; };
  }, [repo, filter]);

  const total = useMemo(() => (receipts ?? []).reduce((sum, r) => sum + grossOf(r), 0), [receipts]);
  const filtered = Object.keys(filter).length > 0;

  if (failed) return <><h1>{t('list.title')}</h1><p role="alert" className="error">{t('common.loadFailed')}</p></>;
  if (!lookups || !receipts) return <><h1>{t('list.title')}</h1><p role="status">{t('common.loading')}</p></>;

  const payerName = (id: string) => lookups.payers.find((p) => p.id === id)?.name ?? id;
  const propertyName = (id: string) => lookups.properties.find((p) => p.id === id)?.name ?? id;

  return (
    <>
      <h1>{t('list.title')}</h1>
      <ReceiptFilters filter={filter} onChange={setFilter} lang={lang}
        payers={lookups.payers} properties={lookups.properties} categories={lookups.categories} />
      <ExportButtons receipts={receipts} filter={filter} lookups={lookups} />

      {receipts.length === 0 ? (
        filtered ? <p>{t('list.noMatch')}</p> : (
          <div className="panel">
            <p>{t('list.empty')}</p>
            <Link to="/erfassen" className="button primary">{t('list.emptyLink')}</Link>
          </div>
        )
      ) : (
        <>
          <p role="status" className="list-summary">
            <span>{t('list.count', { n: receipts.length })}</span>
            <span data-testid="list-sum">{t('list.sum')}: <strong className="amount">{formatCents(total, lang)}</strong></span>
          </p>
          <ul className="receipt-rows" aria-label={t('list.title')}>
            {receipts.map((r) => (
              <li key={r.id}>
                <Link to={`/belege/${r.id}`} className="receipt-row">
                  <span className="rr-head">{t('list.number', { n: r.seqNo })} · {formatDate(r.paymentDate, lang)}</span>
                  <span className="rr-supplier">{r.supplier}</span>
                  <span className="rr-amount amount">{formatCents(grossOf(r), lang)}</span>
                  <span className="rr-meta">{payerName(r.payerId)} · {propertyName(r.propertyId)}</span>
                  <span className={`pill pill-${r.status}`}>{t(`status.${r.status}`)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

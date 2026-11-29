import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { formatCents, sumLines } from '../domain/money';
import type { AuditEntry, Category, FileRef, Payer, Property, Receipt, User } from '../domain/types';
import AuditList from './AuditList';
import { formatDate } from './formatDate';
import OpenFileButton from './OpenFileButton';
import ReceiptForm from './ReceiptForm';
import { useRepo, useUser } from './RepoContext';
import './forms.css';
import './receiptList.css';

interface Loaded {
  receipt: Receipt; audit: AuditEntry[]; users: { id: string; name: string }[]; payers: Payer[]; properties: Property[]; categories: Category[];
}
type State = { kind: 'loading' } | { kind: 'failed' } | { kind: 'missing' } | { kind: 'ready'; data: Loaded };

const METHOD_KEYS = {
  cash: 'receipt.methodCash', card: 'receipt.methodCard', transfer: 'receipt.methodTransfer',
} as const;

/** Mirrors the repo: admins change everything, members only their own unchecked receipts. */
const canEdit = (user: User, r: Receipt) =>
  user.role === 'admin' || (r.createdBy === user.id && r.status !== 'checked');

function ReceiptFiles({ files }: { files: FileRef[] }) {
  const { t } = useTranslation();
  const repo = useRepo();
  // Images load right away; a PDF is signed only when it is opened (signed URLs expire quickly).
  const images = files.filter((f) => f.mime !== 'application/pdf');
  const [urls, setUrls] = useState<Record<string, string | null>>({});
  useEffect(() => {
    let cancelled = false;
    Promise.all(images.map((f) => repo.fileUrl(f.path).then((u) => [f.id, u] as const, () => [f.id, null] as const)))
      .then((pairs) => { if (!cancelled) setUrls(Object.fromEntries(pairs)); });
    return () => { cancelled = true; };
  }, [repo, files]);

  if (files.length === 0) return <p className="muted">{t('detail.noFiles')}</p>;
  return (
    <>
      {files.map((f, i) => {
        if (f.mime === 'application/pdf') {
          return <p key={f.id}><OpenFileButton path={f.path} label={t('detail.openPdf')} /></p>;
        }
        const url = urls[f.id];
        if (url === undefined) return <p key={f.id} role="status">{t('common.loading')}</p>;
        if (url === null) return <p key={f.id} role="alert" className="error">{t('detail.fileFailed')}</p>;
        return <img key={f.id} className="detail-image" src={url} alt={t('detail.imageAlt', { n: i + 1 })} />;
      })}
    </>
  );
}

export default function ReceiptDetail({ editing = false }: { editing?: boolean }) {
  const { t } = useTranslation();
  const repo = useRepo();
  const user = useUser();
  const { lang } = user;
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (): Promise<State> => {
    try {
      const [receipt, audit, users, payers, properties, categories] = await Promise.all([
        repo.getReceipt(id), repo.auditLog(id), repo.listUsers(), repo.listPayers(), repo.listProperties(), repo.listCategories(),
      ]);
      if (receipt.deletedAt) return { kind: 'missing' };
      return { kind: 'ready', data: { receipt, audit, users, payers, properties, categories } };
    } catch (e) {
      return e instanceof Error && e.message === 'not_found' ? { kind: 'missing' } : { kind: 'failed' };
    }
  }, [repo, id]);

  // Reload when switching between view and edit so a saved change shows up.
  useEffect(() => {
    let cancelled = false;
    setState({ kind: 'loading' });
    void load().then((s) => { if (!cancelled) setState(s); });
    return () => { cancelled = true; };
  }, [load, editing]);

  if (state.kind === 'loading') return <p role="status">{t('common.loading')}</p>;
  if (state.kind === 'failed') return <p role="alert" className="error">{t('common.loadFailed')}</p>;
  if (state.kind === 'missing') {
    return (
      <div className="panel">
        <p>{t('detail.notFound')}</p>
        <Link to="/belege" className="button">{t('detail.back')}</Link>
      </div>
    );
  }

  const { receipt: r, audit, users, payers, properties, categories } = state.data;
  const editable = canEdit(user, r);
  const title = t('detail.title', { n: r.seqNo });

  if (editing) {
    return (
      <>
        <h1>{t('detail.editTitle')}</h1>
        {editable
          ? <ReceiptForm mode="edit" initial={r} files={[]} onSaved={() => navigate(`/belege/${r.id}`)} />
          : <p>{t('detail.noEdit')}</p>}
        <p><Link to={`/belege/${r.id}`}>{t('common.cancel')}</Link></p>
      </>
    );
  }

  const act = async (action: () => Promise<unknown>, then?: () => void) => {
    setBusy(true);
    setError('');
    try {
      await action();
      if (then) then(); else setState(await load());
    } catch (e) {
      setError(e instanceof Error && e.message === 'forbidden' ? 'detail.forbidden' : 'detail.actionFailed');
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  const catOf = (cid: string) => categories.find((c) => c.id === cid);
  const catName = (cid: string) => {
    const c = catOf(cid);
    return c ? (lang === 'ru' ? c.nameRu : c.nameDe) : cid;
  };
  const totals = sumLines(r.lines);
  const money = (c: number) => formatCents(c, lang);
  const row = (label: string, value: string) => value && (<><dt>{label}</dt><dd>{value}</dd></>);

  return (
    <>
      <p><Link to="/belege">{t('detail.back')}</Link></p>
      <h1>{title}</h1>
      <p><span className={`pill pill-${r.status}`}>{t(`status.${r.status}`)}</span></p>

      <section className="panel" aria-label={title}>
        <dl className="detail-grid">
          {row(t('receipt.supplier'), r.supplier)}
          {row(t('receipt.invoiceDate'), formatDate(r.invoiceDate, lang))}
          {row(t('receipt.invoiceNo'), r.invoiceNo)}
          {row(t('receipt.property'), properties.find((p) => p.id === r.propertyId)?.name ?? r.propertyId)}
          {row(t('receipt.payer'), payers.find((p) => p.id === r.payerId)?.name ?? r.payerId)}
          {row(t('receipt.paymentDate'), formatDate(r.paymentDate, lang))}
          {r.paymentMethod && row(t('receipt.paymentMethod'), t(METHOD_KEYS[r.paymentMethod]))}
          {row(t('receipt.note'), r.note)}
          {row(t('detail.createdBy'), users.find((u) => u.id === r.createdBy)?.name ?? t('history.unknownUser'))}
        </dl>
      </section>

      <section className="panel" aria-labelledby="rd-lines">
        <h2 id="rd-lines">{t('detail.lines')}</h2>
        <ul className="rows">
          {r.lines.map((l, i) => (
            <li key={i}>
              <span className="row-main">
                {catName(l.categoryId)}
                {catOf(l.categoryId)?.bookingClass && (
                  <span className="muted"> ({t('detail.bookingClass')}: {catOf(l.categoryId)?.bookingClass})</span>
                )}
                {l.label && <span className="muted"> – {l.label}</span>}
                <span className="muted"> · {t('receipt.net')} {money(l.netCents)}, {t('receipt.tax')} {l.taxRate} % {money(l.taxCents)}</span>
              </span>
              <span className="amount">{money(l.grossCents)}</span>
            </li>
          ))}
        </ul>
        <p className="sum">
          {t('receipt.sum', { gross: money(totals.grossCents), net: money(totals.netCents), tax: money(totals.taxCents) })}
        </p>
      </section>

      <section className="panel" aria-labelledby="rd-files">
        <h2 id="rd-files">{t('detail.files')}</h2>
        <ReceiptFiles files={r.files} />
      </section>

      {error && <p role="alert" className="error">{t(error)}</p>}
      <div className="actions panel-actions">
        {editable && <Link to={`/belege/${r.id}/bearbeiten`} className="button primary">{t('detail.edit')}</Link>}
        {user.role === 'admin' && r.status !== 'draft' && (
          <button type="button" disabled={busy} onClick={() => void act(() => repo.setChecked(r.id, r.status !== 'checked'))}>
            {t(r.status === 'checked' ? 'detail.unmarkChecked' : 'detail.markChecked')}
          </button>
        )}
        {editable && !confirming && (
          <button type="button" onClick={() => setConfirming(true)}>{t('detail.delete')}</button>
        )}
      </div>

      {confirming && (
        <div role="alertdialog" aria-labelledby="rd-confirm" className="panel confirm">
          <p id="rd-confirm">{t('detail.confirmDelete')}</p>
          <div className="actions">
            <button type="button" className="primary" disabled={busy}
              onClick={() => void act(() => repo.deleteReceipt(r.id), () => navigate('/belege'))}>
              {t('detail.confirmYes')}
            </button>
            <button type="button" onClick={() => setConfirming(false)}>{t('detail.confirmNo')}</button>
          </div>
        </div>
      )}

      <section className="panel" aria-labelledby="rd-history">
        <h2 id="rd-history">{t('history.title')}</h2>
        <AuditList entries={audit} users={users} lang={lang} payers={payers} properties={properties} />
      </section>
    </>
  );
}

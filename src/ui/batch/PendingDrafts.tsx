import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { formatCents, sumLines } from '../../domain/money';
import type { Receipt } from '../../domain/types';
import ReceiptForm from '../ReceiptForm';
import { useRepo, useUser } from '../RepoContext';
import DiscardControl from './DiscardControl';
import DraftFiles, { DraftThumb } from './DraftFiles';

type Defaults = { propertyId: string; payerId: string };
const oldestFirst = (a: Receipt, b: Receipt) => a.createdAt.localeCompare(b.createdAt) || a.seqNo - b.seqNo;

/** All drafts of all users, oldest first; confirming one opens the form and then moves on to the next. */
export default function PendingDrafts({ refreshKey }: { refreshKey: number }) {
  const { t } = useTranslation();
  const repo = useRepo();
  const { lang } = useUser();
  const [drafts, setDrafts] = useState<Receipt[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [defaults, setDefaults] = useState<Defaults | undefined>();
  const [confirmedAny, setConfirmedAny] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [list, users] = await Promise.all([repo.listReceipts({ status: 'draft' }), repo.listUsers()]);
      setNames(Object.fromEntries(users.map((u) => [u.id, u.name])));
      setDrafts(list.sort(oldestFirst));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [repo]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  const current = drafts?.find((d) => d.id === openId) ?? null;

  function onConfirmed(saved: Receipt) {
    setDefaults({ propertyId: saved.propertyId, payerId: saved.payerId });
    setConfirmedAny(true);
    const list = drafts ?? [];
    const at = list.findIndex((d) => d.id === saved.id);
    const rest = list.filter((d) => d.id !== saved.id);
    setDrafts(rest);
    setOpenId((rest[at] ?? rest[0])?.id ?? null);
    void load();
  }

  async function discard(draft: Receipt) {
    setBusy(true);
    setError('');
    try {
      await repo.deleteReceipt(draft.id);
      if (openId === draft.id) setOpenId(null);
      await load();
    } catch (e) {
      setError(e instanceof Error && e.message === 'forbidden' ? 'detail.forbidden' : 'batch.pending.discardFailed');
    } finally {
      setBusy(false);
    }
  }

  const heading = <h2 id="batch-pending">{t('batch.pending.title')}</h2>;
  if (failed) return <section className="panel" aria-labelledby="batch-pending">{heading}<p role="alert" className="error">{t('common.loadFailed')}</p></section>;
  if (!drafts) return <section className="panel" aria-labelledby="batch-pending">{heading}<p role="status">{t('common.loading')}</p></section>;

  if (current) {
    return (
      <section className="panel" aria-labelledby="batch-pending">
        {heading}
        <p className="muted">{t('batch.pending.open', { n: drafts.length })}</p>
        <p><button type="button" onClick={() => { setOpenId(null); setError(''); }}>{t('batch.pending.back')}</button></p>
        <DraftFiles files={current.files} />
        <ReceiptForm key={current.id} mode="edit" initial={current} files={[]} defaults={defaults} onSaved={onConfirmed} />
        {error && <p role="alert" className="error">{t(error)}</p>}
        <DiscardControl disabled={busy} onDiscard={() => void discard(current)} />
      </section>
    );
  }

  return (
    <section className="panel" aria-labelledby="batch-pending">
      {heading}
      {error && <p role="alert" className="error">{t(error)}</p>}
      {drafts.length === 0 ? (
        confirmedAny ? (
          <div role="status">
            <p>{t('batch.pending.done')}</p>
            <div className="actions">
              <Link className="button primary" to="/belege">{t('batch.pending.toList')}</Link>
              <Link className="button" to="/">{t('batch.pending.toStats')}</Link>
            </div>
          </div>
        ) : <p className="muted">{t('batch.pending.empty')}</p>
      ) : (
        <ul className="batch-drafts" aria-labelledby="batch-pending">
          {drafts.map((d) => {
            const gross = d.lines.length > 0 ? formatCents(sumLines(d.lines).grossCents, lang) : '';
            return (
              <li key={d.id} className="batch-draft">
                <DraftThumb file={d.files[0]} />
                <div className="batch-draft-main">
                  <strong>{d.supplier || t('batch.pending.noSupplier')}</strong>
                  {gross && <span className="amount">{gross}</span>}
                  <span className="muted">{t('batch.pending.uploadedBy', { name: names[d.createdBy] ?? t('history.unknownUser') })}</span>
                </div>
                <div className="actions batch-draft-actions">
                  <button type="button" className="primary" onClick={() => { setOpenId(d.id); setError(''); }}>
                    {t('batch.pending.confirm')}
                  </button>
                  <DiscardControl disabled={busy} onDiscard={() => void discard(d)} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

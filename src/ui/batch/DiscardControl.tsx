import { useState } from 'react';
import { useTranslation } from 'react-i18next';

/** "Verwerfen" with an inline confirmation (no window.confirm). */
export default function DiscardControl({ onDiscard, disabled }: { onDiscard: () => void; disabled?: boolean }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return <button type="button" disabled={disabled} onClick={() => setAsking(true)}>{t('batch.pending.discard')}</button>;
  }
  return (
    <div role="alertdialog" aria-label={t('batch.pending.discardAsk')} className="batch-confirm">
      <p>{t('batch.pending.discardAsk')}</p>
      <div className="actions">
        <button type="button" className="primary" disabled={disabled}
          onClick={() => { setAsking(false); onDiscard(); }}>{t('batch.pending.discardYes')}</button>
        <button type="button" onClick={() => setAsking(false)}>{t('batch.pending.discardNo')}</button>
      </div>
    </div>
  );
}

import { useTranslation } from 'react-i18next';
import { formatCents, sumLines } from '../domain/money';
import type { AuditEntry, Lang, Line, Payer, Property } from '../domain/types';
import { formatDate, formatDateTime } from './formatDate';

const EMPTY_VALUE = '–';
const FIELD_KEYS = [
  'supplier', 'invoiceDate', 'invoiceNo', 'propertyId', 'payerId', 'paymentDate', 'paymentMethod', 'note', 'status', 'lines',
];
const METHOD_KEYS: Record<string, string> = {
  '': 'receipt.methodNone', cash: 'receipt.methodCash', card: 'receipt.methodCard', transfer: 'receipt.methodTransfer',
};

interface Props {
  entries: AuditEntry[];
  users: { id: string; name: string }[];
  lang: Lang;
  payers: Payer[];
  properties: Property[];
}

/** Change history of one receipt: who, when, what (old -> new). */
export default function AuditList({ entries, users, lang, payers, properties }: Props) {
  const { t } = useTranslation();
  // Fallback only for ids missing from the list (e.g. a removed account).
  const who = (id: string) => users.find((u) => u.id === id)?.name ?? t('history.unknownUser');

  const show = (field: string, value: unknown): string => {
    if (value === '' || value === null || value === undefined) return EMPTY_VALUE;
    const text = String(value);
    switch (field) {
      case 'propertyId': return properties.find((p) => p.id === text)?.name ?? text;
      case 'payerId': return payers.find((p) => p.id === text)?.name ?? text;
      case 'invoiceDate':
      case 'paymentDate': return formatDate(text, lang);
      case 'status': return t(`status.${text}`, { defaultValue: text });
      case 'paymentMethod': return t(METHOD_KEYS[text] ?? 'receipt.methodNone');
      case 'lines': {
        const lines = value as Line[];
        return t('history.linesSummary', { n: lines.length, gross: formatCents(sumLines(lines).grossCents, lang) });
      }
      default: return text;
    }
  };

  if (entries.length === 0) return <p className="muted">{t('history.empty')}</p>;
  return (
    <ul className="history" aria-label={t('history.title')}>
      {entries.map((e, i) => (
        <li key={`${e.at}-${i}`}>
          <span>{t('history.entry', { user: who(e.userId), date: formatDateTime(e.at, lang), action: t(`history.${e.action}`) })}</span>
          {Object.keys(e.changes).length > 0 && (
            <ul>
              {Object.entries(e.changes).map(([field, [from, to]]) => (
                <li key={field}>
                  {t('history.change', {
                    field: FIELD_KEYS.includes(field) ? t(`history.fields.${field}`) : field,
                    from: show(field, from), to: show(field, to),
                  })}
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

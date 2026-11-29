import { useTranslation } from 'react-i18next';

export interface SourceEntry {
  id: string;
  file: File;
  kind: 'image' | 'pdf';
  thumb: string | null;
  pages: { page: number; thumb: string | null; joinsPrevious: boolean }[];
  loading: boolean;
  unreadable: boolean;
}

interface Props {
  sources: SourceEntry[];
  disabled: boolean;
  onRemove: (id: string) => void;
  onJoin: (id: string, page: number, joins: boolean) => void;
}

/** The chosen files; PDF pages are shown as thumbnails with a "belongs to the previous receipt" tick. */
export default function SourceList({ sources, disabled, onRemove, onJoin }: Props) {
  const { t } = useTranslation();
  if (sources.length === 0) return null;
  return (
    <ul className="batch-sources">
      {sources.map((s) => (
        <li key={s.id} className="batch-source">
          <div className="batch-source-head">
            {s.thumb && <img className="batch-thumb" loading="lazy" decoding="async" src={s.thumb} alt={t('capture.preview')} />}
            <span className="batch-item-name">{s.file.name}</span>
            <button type="button" disabled={disabled} aria-label={t('batch.removeFile', { name: s.file.name })}
              onClick={() => onRemove(s.id)}>×</button>
          </div>
          {s.loading && <p role="status" className="muted">{t('batch.loadingPages')}</p>}
          {s.unreadable && <p role="alert" className="error">{t('batch.pdfUnreadable')}</p>}
          {s.pages.length > 1 && <p className="muted">{t('batch.joinHint')}</p>}
          {s.pages.length > 0 && (
            <ul className="batch-pages">
              {s.pages.map((p, i) => (
                <li key={p.page} className="batch-page">
                  {p.thumb && <img className="batch-page-thumb" loading="lazy" decoding="async" src={p.thumb} alt={t('batch.pageAlt', { n: p.page })} />}
                  <span>{t('batch.pageAlt', { n: p.page })}</span>
                  {i > 0 && (
                    <label className="batch-join">
                      <input type="checkbox" checked={p.joinsPrevious} disabled={disabled}
                        aria-label={t('batch.joinPrevious', { n: p.page })}
                        onChange={(e) => onJoin(s.id, p.page, e.target.checked)} />
                      <span>{t('batch.join')}</span>
                    </label>
                  )}
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

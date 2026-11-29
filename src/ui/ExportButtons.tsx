import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { exportExcel, exportZip, type ExportRequest } from '../export/runExport';
import type { MissingFiles } from '../export/workbook';
import { useRepo, useUser } from './RepoContext';

interface Props {
  receipts: ExportRequest['receipts'];
  filter: ExportRequest['filter'];
  lookups: Pick<ExportRequest['ctx'], 'payers' | 'properties' | 'categories'>;
}

/** Excel and ZIP export of exactly the receipts shown in the list. */
export default function ExportButtons({ receipts, filter, lookups }: Props) {
  const { t } = useTranslation();
  const repo = useRepo();
  const { lang } = useUser();
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [missing, setMissing] = useState<MissingFiles[]>([]);

  async function run(kind: typeof exportExcel) {
    setRunning(true);
    setFailed(false);
    setMissing([]);
    setProgress(null);
    try {
      const gone = await kind({
        repo, receipts, filter, ctx: { ...lookups, lang },
        onProgress: (done, total) => setProgress({ done, total }),
      });
      setMissing(gone);
    } catch {
      setFailed(true);
    } finally {
      setRunning(false);
      setProgress(null);
    }
  }

  const disabled = running || receipts.length === 0;
  const missingCount = missing.reduce((n, m) => n + m.fileNames.length, 0);

  return (
    <section className="export-box">
      <div className="export-buttons">
        <button type="button" className="button" disabled={disabled} onClick={() => void run(exportExcel)}>
          {t('export.excel')}
        </button>
        <button type="button" className="button" disabled={disabled} onClick={() => void run(exportZip)}>
          {t('export.zip')}
        </button>
      </div>
      {running && (
        <p role="status">
          {progress ? t('export.progress', { done: progress.done, total: progress.total }) : t('export.working')}
        </p>
      )}
      {failed && <p role="alert" className="error">{t('export.failed')}</p>}
      {missing.length > 0 && (
        <div role="alert" className="export-warning">
          <p>{t('export.missingTitle', { n: missingCount })}</p>
          <ul>
            {missing.map((m) => (
              <li key={`${m.seqNo}`}>{t('export.missingItem', { n: m.seqNo, supplier: m.supplier, files: m.fileNames.join('; ') })}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

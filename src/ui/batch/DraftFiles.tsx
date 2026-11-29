import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FileRef } from '../../domain/types';
import OpenFileButton from '../OpenFileButton';
import { useRepo } from '../RepoContext';

/** Signed URLs of a draft's files; `first` shows only the first one (thumbnail use). */
export function useFileUrls(files: FileRef[]): (string | null)[] {
  const repo = useRepo();
  const [urls, setUrls] = useState<(string | null)[]>([]);
  // Keyed by path: callers build a fresh array on every render.
  const paths = files.map((f) => f.path).join('\n');
  useEffect(() => {
    let cancelled = false;
    Promise.all((paths ? paths.split('\n') : []).map((p) => repo.fileUrl(p).catch(() => null))).then((list) => {
      if (!cancelled) setUrls(list);
    });
    return () => { cancelled = true; };
  }, [repo, paths]);
  return urls;
}

export function DraftThumb({ file }: { file: FileRef | undefined }) {
  const { t } = useTranslation();
  const [url] = useFileUrls(file ? [file] : []);
  if (!file || !url || file.mime === 'application/pdf') return <span className="batch-thumb batch-thumb-empty" aria-hidden="true" />;
  return <img className="batch-thumb" src={url} alt={t('capture.preview')} />;
}

export default function DraftFiles({ files }: { files: FileRef[] }) {
  const { t } = useTranslation();
  // Images load right away; a PDF is signed only when it is opened (signed URLs expire quickly).
  const images = files.filter((f) => f.mime !== 'application/pdf');
  const urls = useFileUrls(images);
  return (
    <div className="batch-files">
      {files.map((f) => {
        if (f.mime === 'application/pdf') {
          return <p key={f.id}><OpenFileButton path={f.path} label={t('detail.openPdf')} /></p>;
        }
        const i = images.indexOf(f);
        const url = urls[i];
        if (!url) return null;
        return <img key={f.id} className="detail-image" src={url} alt={t('batch.pending.fileAlt', { n: i + 1 })} />;
      })}
    </div>
  );
}

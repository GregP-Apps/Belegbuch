import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRepo } from './RepoContext';

/**
 * Opens a stored file (PDF, document) in a new tab. The signed URL lives only briefly, so it is
 * signed when the button is used, not when the page loads. The tab is opened inside the click so
 * that pop-up blockers allow it; it receives the URL once signing has finished.
 */
export default function OpenFileButton({ path, label }: { path: string; label: string }) {
  const { t } = useTranslation();
  const repo = useRepo();
  const [failed, setFailed] = useState(false);

  const open = async () => {
    setFailed(false);
    const win = window.open('', '_blank');
    try {
      const url = await repo.fileUrl(path);
      if (win) {
        win.opener = null;
        win.location.href = url;
      } else {
        window.open(url, '_blank', 'noopener');
      }
    } catch {
      win?.close();
      setFailed(true);
    }
  };

  return (
    <>
      <button type="button" className="button" onClick={() => void open()}>{label}</button>
      {failed && <span role="alert" className="error"> {t('common.fileOpenFailed')}</span>}
    </>
  );
}

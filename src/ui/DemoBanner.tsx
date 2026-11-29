import { useTranslation } from 'react-i18next';
import './demoBanner.css';

/** Shown while the app runs on the in-memory repo: nothing entered is kept. */
export default function DemoBanner() {
  const { t } = useTranslation();
  return <p className="demo-banner" role="note">{t('app.demoBanner')}</p>;
}

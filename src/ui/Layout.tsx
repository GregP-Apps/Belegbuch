import { NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import './layout.css';

const NAV_ITEMS = [
  { to: '/', key: 'nav.stats', end: true },
  { to: '/belege', key: 'nav.receipts', end: false },
  { to: '/erfassen', key: 'nav.capture', end: false },
  { to: '/dokumente', key: 'nav.documents', end: false },
  { to: '/einstellungen', key: 'nav.settings', end: false },
] as const;

export default function Layout() {
  const { t } = useTranslation();
  return (
    <div className="layout">
      <nav className="layout-nav" aria-label={t('nav.label')}>
        <span className="layout-brand">{t('app.name')}</span>
        <ul>
          {NAV_ITEMS.map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} end={item.end}>
                {t(item.key)}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <main className="layout-main">
        <Outlet />
      </main>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { createMemoryRepo } from './data/memoryRepo';
import type { Repo } from './data/repo';
import { createConfiguredRepo } from './data/supabaseClient';
import type { Lang, User } from './domain/types';
import { initI18n } from './i18n';
import BatchPage from './ui/BatchPage';
import CapturePage from './ui/CapturePage';
import DemoBanner from './ui/DemoBanner';
import DocumentsPage from './ui/DocumentsPage';
import Layout from './ui/Layout';
import Login from './ui/Login';
import { RepoProvider } from './ui/RepoContext';
import ReceiptDetail from './ui/ReceiptDetail';
import ReceiptsPage from './ui/ReceiptsPage';
import SettingsPage from './ui/SettingsPage';
import StatsPage from './ui/StatsPage';

function RequireUser({ user }: { user: User | null }) {
  return user ? <Outlet /> : <Navigate to="/anmelden" replace />;
}

interface AppProps {
  /** Data source. Without one, Supabase is used when VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
   *  are set, otherwise an in-memory demo (with a visible banner). */
  repo?: Repo;
  /** Language to switch to while nobody is signed in (tests). Without it the language chosen at
   *  start-up (main.tsx: remembered or browser language) stays; after sign-in the user's own wins. */
  lang?: Lang;
}

export default function App({ repo, lang }: AppProps) {
  const { t } = useTranslation();
  const [{ repo: activeRepo, demo }] = useState<{ repo: Repo; demo: boolean }>(() => {
    if (repo) return { repo, demo: false };
    const configured = createConfiguredRepo(import.meta.env);
    return configured ? { repo: configured, demo: false } : { repo: createMemoryRepo(), demo: true };
  });
  // undefined: still asking the repo, null: signed out.
  const [user, setUser] = useState<User | null | undefined>(undefined);

  // i18n itself is initialised once at start-up (main.tsx, test setup); here we only switch.
  useEffect(() => { if (lang) initI18n(lang); }, [lang]);

  useEffect(() => {
    let cancelled = false;
    activeRepo.currentUser().then(
      (u) => {
        if (cancelled) return;
        if (u) initI18n(u.lang);
        setUser(u);
      },
      () => { if (!cancelled) setUser(null); },
    );
    return () => { cancelled = true; };
  }, [activeRepo]);

  if (user === undefined) {
    return (
      <>
        {demo && <DemoBanner />}
        <p role="status">{t('common.loading')}</p>
      </>
    );
  }

  return (
    <RepoProvider repo={activeRepo} user={user} onUserChange={setUser}>
      {demo && <DemoBanner />}
      <Routes>
        <Route path="/anmelden" element={user ? <Navigate to="/" replace /> : <Login />} />
        <Route element={<RequireUser user={user} />}>
          <Route element={<Layout />}>
            <Route path="/" element={<StatsPage />} />
            <Route path="/erfassen" element={<CapturePage />} />
            <Route path="/stapel" element={<BatchPage />} />
            <Route path="/belege" element={<ReceiptsPage />} />
            <Route path="/belege/:id" element={<ReceiptDetail />} />
            <Route path="/belege/:id/bearbeiten" element={<ReceiptDetail editing />} />
            <Route path="/einstellungen" element={<SettingsPage />} />
            <Route path="/dokumente" element={<DocumentsPage />} />
          </Route>
        </Route>
      </Routes>
    </RepoProvider>
  );
}

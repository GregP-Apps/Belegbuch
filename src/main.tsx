import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { routerBasename } from './basePath';
import { initI18n, resolveInitialLang } from './i18n';

// Before the first render, so a Russian visitor never sees German first.
initI18n(resolveInitialLang());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename={routerBasename(import.meta.env.BASE_URL)}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);

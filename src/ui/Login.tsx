import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { initI18n, type Lang } from '../i18n';
import { useRepo, useUserChange } from './RepoContext';
import './forms.css';

export default function Login() {
  const { t, i18n } = useTranslation();
  const repo = useRepo();
  const onUserChange = useUserChange();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFailed(false);
    try {
      await repo.signIn(email.trim(), password);
      const user = await repo.currentUser();
      if (!user) throw new Error('forbidden');
      initI18n(user.lang);
      onUserChange(user);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <div role="group" aria-label={t('login.language')} className="login-lang">
        {(['de', 'ru'] as Lang[]).map((l) => (
          <button key={l} type="button" lang={l} aria-pressed={i18n.language === l} onClick={() => initI18n(l)}>
            {t(l === 'de' ? 'login.langDe' : 'login.langRu')}
          </button>
        ))}
      </div>
      <h1>{t('pages.login')}</h1>
      <form className="panel" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="login-email">{t('login.email')}</label>
          <input id="login-email" type="email" autoComplete="username" value={email}
            onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="login-password">{t('login.password')}</label>
          <input id="login-password" type="password" autoComplete="current-password" value={password}
            onChange={(e) => setPassword(e.target.value)} required />
        </div>
        {failed && <p role="alert" className="error">{t('login.error')}</p>}
        <button type="submit" className="primary" disabled={busy}>{t('login.submit')}</button>
      </form>
    </main>
  );
}

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/** Ids of the helper texts an input points to with aria-describedby. */
export function describedBy(id: string, suggested: boolean, invalid: boolean): string | undefined {
  const ids = [suggested ? `${id}-suggestion` : '', invalid ? `${id}-error` : ''].filter(Boolean);
  return ids.length > 0 ? ids.join(' ') : undefined;
}

interface FieldProps {
  id: string;
  label: string;
  /** The value comes from recognition or history and has not been confirmed yet. */
  suggested?: boolean;
  /** Translated inline hint for unusable input. */
  error?: string;
  children: ReactNode;
}

/** Label, control and the "suggestion" mark / inline hint belonging to it. */
export function Field({ id, label, suggested = false, error, children }: FieldProps) {
  const { t } = useTranslation();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {suggested && <span id={`${id}-suggestion`} className="badge">{t('receipt.suggestion')}</span>}
      {error && <p id={`${id}-error`} className="hint-error">{error}</p>}
    </div>
  );
}

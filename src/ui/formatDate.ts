import type { Lang } from '../domain/types';

/** "2026-11-14" -> "14.11.2026" (same pattern in de and ru). Anything else is returned unchanged. */
export function formatDate(iso: string, _lang?: Lang): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}

/** ISO timestamp -> "14.11.2026, 10:30" in the viewer's time zone. */
export function formatDateTime(isoTimestamp: string, lang?: Lang): string {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return isoTimestamp;
  const p = (n: number) => String(n).padStart(2, '0');
  const date = formatDate(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, lang);
  return `${date}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

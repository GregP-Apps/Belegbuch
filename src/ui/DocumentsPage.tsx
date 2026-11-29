import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { localIsoDate } from '../domain/localDate';
import type { Doc, Property } from '../domain/types';
import { Field } from './FormField';
import { formatDate } from './formatDate';
import OpenFileButton from './OpenFileButton';
import { useRepo, useUser } from './RepoContext';
import './forms.css';
import './documents.css';

const KINDS: Doc['kind'][] = ['lease', 'purchase', 'authority', 'plan', 'insurance', 'other'];
const MAX_BYTES = 25 * 1024 * 1024;

const today = () => localIsoDate();
const baseName = (name: string) => name.replace(/\.[^./\\]*$/, '');
/** Newest date first; among equal dates the later saved one (later in the list) first. */
const newestFirst = (docs: Doc[]) =>
  docs.map((d, i) => ({ d, i })).sort((a, b) => b.d.date.localeCompare(a.d.date) || b.i - a.i).map((x) => x.d);

function DocEntry({ doc, canDelete, onDeleted }: {
  doc: Doc; canDelete: boolean; onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const repo = useRepo();
  const { lang } = useUser();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await repo.deleteDoc(doc.id);
      onDeleted();
    } catch (e) {
      setError(e instanceof Error && e.message === 'forbidden' ? 'docs.forbidden' : 'docs.deleteFailed');
      setConfirming(false);
      setBusy(false);
    }
  };

  return (
    <li>
      <span className="row-main">
        <strong className="doc-title">{doc.title}</strong>
        <span className="muted"> · {formatDate(doc.date, lang)}</span>
        {doc.note && <p className="doc-note muted">{doc.note}</p>}
      </span>
      <span className="doc-actions">
        <OpenFileButton path={doc.file.path} label={t('docs.open')} />
        {canDelete && !confirming && <button type="button" onClick={() => setConfirming(true)}>{t('docs.delete')}</button>}
      </span>
      {error && <p role="alert" className="error" style={{ flex: '1 1 100%' }}>{t(error)}</p>}
      {confirming && (
        <div role="alertdialog" aria-labelledby={`dc-${doc.id}`} className="panel confirm" style={{ flex: '1 1 100%' }}>
          <p id={`dc-${doc.id}`}>{t('docs.confirmDelete')}</p>
          <div className="actions">
            <button type="button" className="primary" disabled={busy} onClick={() => void remove()}>{t('docs.confirmYes')}</button>
            <button type="button" onClick={() => setConfirming(false)}>{t('docs.confirmNo')}</button>
          </div>
        </div>
      )}
    </li>
  );
}

function UploadForm({ propertyId, onSaved }: { propertyId: string; onSaved: (propertyId: string) => void }) {
  const { t } = useTranslation();
  const repo = useRepo();
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [title, setTitle] = useState('');
  const [titleEdited, setTitleEdited] = useState(false);
  const [kind, setKind] = useState<Doc['kind'] | ''>('');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const missing = [
    !file && t('docs.file'),
    !title.trim() && t('docs.docTitle'),
    !kind && t('docs.kindLabel'),
  ].filter(Boolean) as string[];

  const onFile = (f: File | null) => {
    setError('');
    if (f && f.size > MAX_BYTES) {
      setFile(null);
      setFileKey((k) => k + 1);
      setError('docs.tooLarge');
      return;
    }
    setFile(f);
    if (f && !titleEdited) setTitle(baseName(f.name));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file || !kind || !title.trim() || saving) return;
    setSaving(true);
    setError('');
    try {
      await repo.saveDoc({ propertyId, title: title.trim(), kind, date: date || today(), note: note.trim() }, file);
      setFile(null); setFileKey((k) => k + 1);
      setTitle(''); setTitleEdited(false); setKind(''); setDate(today()); setNote('');
      onSaved(propertyId);
    } catch {
      setError('docs.uploadFailed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="panel" onSubmit={(e) => void submit(e)} aria-labelledby="dc-upload">
      <h2 id="dc-upload">{t('docs.uploadTitle')}</h2>
      <Field id="dc-file" label={t('docs.file')}>
        <input key={fileKey} id="dc-file" type="file" accept="application/pdf,image/*"
          onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
      </Field>
      <Field id="dc-title" label={t('docs.docTitle')}>
        <input id="dc-title" type="text" value={title} required
          onChange={(e) => { setTitle(e.target.value); setTitleEdited(true); }} />
      </Field>
      <Field id="dc-kind" label={t('docs.kindLabel')}>
        <select id="dc-kind" value={kind} required onChange={(e) => setKind(e.target.value as Doc['kind'] | '')}>
          <option value="">{t('docs.kindChoose')}</option>
          {KINDS.map((k) => <option key={k} value={k}>{t(`docs.kind.${k}`)}</option>)}
        </select>
      </Field>
      <Field id="dc-date" label={t('docs.date')}>
        <input id="dc-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field id="dc-note" label={t('docs.note')}>
        <input id="dc-note" type="text" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {error && <p role="alert" className="error">{t(error)}</p>}
      {missing.length > 0 && <p className="muted">{t('docs.missing', { fields: missing.join(', ') })}</p>}
      <div className="actions">
        <button type="submit" className="primary" disabled={saving || missing.length > 0}>
          {t(saving ? 'docs.uploading' : 'docs.upload')}
        </button>
      </div>
    </form>
  );
}

export default function DocumentsPage() {
  const { t } = useTranslation();
  const repo = useRepo();
  const user = useUser();
  const [properties, setProperties] = useState<Property[] | null>(null);
  const [selected, setSelected] = useState('');
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [failed, setFailed] = useState(false);
  // Guards against a slow answer for a property that is no longer selected.
  const current = useRef('');
  current.current = selected;

  useEffect(() => {
    let cancelled = false;
    repo.listProperties().then(
      (list) => {
        if (cancelled) return;
        const active = list.filter((p) => p.active);
        setProperties(active);
        setSelected((s) => s || active[0]?.id || '');
      },
      () => { if (!cancelled) setFailed(true); },
    );
    return () => { cancelled = true; };
  }, [repo]);

  const loadDocs = useCallback(async (propertyId: string) => {
    try {
      const list = newestFirst(await repo.listDocs(propertyId));
      if (current.current !== propertyId) return;
      setDocs(list);
    } catch {
      if (current.current === propertyId) setFailed(true);
    }
  }, [repo]);

  useEffect(() => {
    if (!selected) return;
    setDocs(null);
    void loadDocs(selected);
  }, [selected, loadDocs]);

  const heading = <h1>{t('docs.title')}</h1>;
  if (failed) return <>{heading}<p role="alert" className="error">{t('common.loadFailed')}</p></>;
  if (!properties) return <>{heading}<p role="status">{t('common.loading')}</p></>;
  if (properties.length === 0) return <>{heading}<p>{t('docs.noProperties')}</p></>;

  return (
    <div className="docs">
      {heading}
      <div role="group" aria-label={t('docs.property')} className="doc-switch">
        {properties.map((p) => (
          <button key={p.id} type="button" aria-pressed={p.id === selected} onClick={() => setSelected(p.id)}>
            {p.name}
          </button>
        ))}
      </div>

      {!docs ? <p role="status">{t('common.loading')}</p> : docs.length === 0 ? (
        <p className="panel">{t('docs.empty')}</p>
      ) : (
        KINDS.map((kind) => {
          const group = docs.filter((d) => d.kind === kind);
          if (group.length === 0) return null;
          return (
            <section key={kind} className="panel" aria-labelledby={`dc-g-${kind}`}>
              <h2 id={`dc-g-${kind}`}>{t(`docs.kind.${kind}`)}</h2>
              <ul className="rows">
                {group.map((d) => (
                  <DocEntry key={d.id} doc={d} canDelete={user.role === 'admin'}
                    onDeleted={() => void loadDocs(selected)} />
                ))}
              </ul>
            </section>
          );
        })
      )}

      <UploadForm propertyId={selected} onSaved={(pid) => { if (pid === current.current) void loadDocs(pid); }} />
    </div>
  );
}

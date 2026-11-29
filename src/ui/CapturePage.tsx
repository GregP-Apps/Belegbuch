import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { localIsoDate } from '../domain/localDate';
import { extractFields } from '../domain/extract';
import type { Receipt } from '../domain/types';
import { prepareImage } from '../ocr/prepareImage';
import { recognize } from '../ocr/recognize';
import { splitPdf } from '../ocr/splitPdf';
import ReceiptForm, { type Recognition } from './ReceiptForm';
import { useRepo } from './RepoContext';
import './forms.css';
import './receipt.css';

const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
const isImage = (f: File) => f.type.startsWith('image/');

function previewUrl(blob: Blob): string | null {
  return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : null;
}
const jpegName = (name: string) => name.replace(/\.[^.]*$/, '') + '.jpg';

/** One file of the receipt: what gets uploaded, and its on-screen preview. */
interface Picked { key: number; file: File; preview: string | null }

/**
 * Choose one or more photos or one PDF, run on-device recognition on the first file, and fill the
 * receipt form with suggestions. All chosen photos are uploaded in order.
 */
export default function CapturePage() {
  const { t } = useTranslation();
  const repo = useRepo();
  const navigate = useNavigate();
  const [picked, setPicked] = useState<Picked[]>([]);
  const [recognition, setRecognition] = useState<Recognition | undefined>();
  const [unsupported, setUnsupported] = useState(false);
  // Bumped whenever the selection is replaced; work for an older selection is dropped.
  const run = useRef(0);
  const nextKey = useRef(0);
  const previews = useRef(new Set<string>());

  useEffect(() => () => { for (const u of previews.current) URL.revokeObjectURL(u); }, []);

  const entry = (file: File, previewOf: Blob): Picked => {
    const preview = previewUrl(previewOf);
    if (preview) previews.current.add(preview);
    return { key: nextKey.current++, file, preview };
  };
  const release = (items: Picked[]) => {
    for (const p of items) {
      if (p.preview && previews.current.delete(p.preview)) URL.revokeObjectURL(p.preview);
    }
  };
  const replaceWith = (items: Picked[]) => setPicked((old) => { release(old); return items; });

  async function recognizeText(input: Parameters<typeof recognize>[0], id: number) {
    try {
      const text = await recognize(input);
      const rates = await repo.listTaxRates();
      if (run.current === id) setRecognition({ status: 'done', fields: extractFields(text, localIsoDate(), rates) });
    } catch {
      if (run.current === id) setRecognition({ status: 'failed' });
    }
  }

  /** The prepared JPEG of a photo (or the original when it cannot be decoded here). */
  async function preparePhoto(file: File): Promise<{ item: Picked; jpeg: Blob | null }> {
    try {
      const jpeg = await prepareImage(file);
      return { item: entry(new File([jpeg], jpegName(file.name), { type: 'image/jpeg' }), jpeg), jpeg };
    } catch {
      // Not decodable here: keep the original so nothing is lost.
      return { item: entry(file, file), jpeg: null };
    }
  }

  async function handlePdf(file: File, id: number) {
    // The original PDF is attached as is; page 1 is what gets recognised.
    replaceWith([{ key: nextKey.current++, file, preview: null }]);
    try {
      const [first] = await splitPdf(file);
      if (run.current !== id) return;
      if (!first) throw new Error('invalid');
      const withPreview = entry(file, first.image);
      replaceWith([withPreview]);
      await recognizeText({ text: first.text, image: first.image }, id);
    } catch {
      if (run.current === id) setRecognition({ status: 'failed' });
    }
  }

  /** A new selection: one PDF, or one or more photos. */
  async function replaceSelection(files: File[]) {
    const id = ++run.current;
    setUnsupported(false);
    const pdf = files.find(isPdf);
    const photos = files.filter((f) => !isPdf(f) && isImage(f));
    if (!pdf && photos.length === 0) {
      setUnsupported(true);
      return;
    }
    setRecognition({ status: 'running' });
    if (pdf) {
      await handlePdf(pdf, id);
      return;
    }
    replaceWith([]);
    const items: Picked[] = [];
    let firstJpeg: Blob | null = null;
    for (const [i, photo] of photos.entries()) {
      const { item, jpeg } = await preparePhoto(photo);
      if (run.current !== id) { release([item]); return; }
      items.push(item);
      if (i === 0) firstJpeg = jpeg;
    }
    replaceWith(items);
    if (firstJpeg) await recognizeText(firstJpeg, id);
    else setRecognition({ status: 'failed' });
  }

  /** More photos for the same receipt: appended, no new recognition. */
  async function addPhotos(files: File[]) {
    const id = run.current;
    setUnsupported(false);
    const photos = files.filter((f) => !isPdf(f) && isImage(f));
    if (photos.length < files.length) setUnsupported(true);
    for (const photo of photos) {
      const { item } = await preparePhoto(photo);
      if (run.current !== id) { release([item]); return; }
      setPicked((old) => [...old, item]);
    }
  }

  function remove(key: number) {
    setPicked((old) => {
      release(old.filter((p) => p.key === key));
      return old.filter((p) => p.key !== key);
    });
  }

  const pickWith = (handler: (files: File[]) => Promise<void>) => (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length > 0) void handler(files);
  };

  const onSaved = (r: Receipt) => navigate(`/belege/${r.id}`);
  const files = picked.map((p) => p.file);
  const hasPhotos = picked.length > 0 && !picked.some((p) => isPdf(p.file));

  return (
    <div className="capture">
      <h1>{t('capture.title')}</h1>
      <div className="capture-actions">
        <label className="button file-button primary">
          {t('capture.takePhoto')}
          <input type="file" accept="image/*" capture="environment" onChange={pickWith(replaceSelection)} />
        </label>
        <label className="button file-button">
          {t('capture.chooseFile')}
          <input type="file" accept="image/*,application/pdf" multiple onChange={pickWith(replaceSelection)} />
        </label>
        {hasPhotos && (
          <label className="button file-button">
            {t('capture.addPhoto')}
            <input type="file" accept="image/*" multiple onChange={pickWith(addPhotos)} />
          </label>
        )}
      </div>
      <p><Link to="/stapel" className="button">{t('capture.batchLink')}</Link></p>
      {unsupported && <p role="alert" className="error">{t('capture.unsupported')}</p>}
      {picked.length > 0 && (
        <ul className="capture-files" aria-label={t('capture.files')}>
          {picked.map((p, i) => (
            <li key={p.key}>
              {p.preview
                ? <img className="preview" src={p.preview} alt={t('capture.previewN', { n: i + 1 })} />
                : <span className="muted">{p.file.name}</span>}
              <button type="button" onClick={() => remove(p.key)}>{t('capture.removeFile', { n: i + 1 })}</button>
            </li>
          ))}
        </ul>
      )}
      <ReceiptForm mode="create" files={files} recognition={recognition} onSaved={onSaved} />
    </div>
  );
}

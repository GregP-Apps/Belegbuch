import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { newUuid } from '../data/uuid';
import { localIsoDate } from '../domain/localDate';
import { disposeRecognizer } from '../ocr/recognize';
import { splitPdf } from '../ocr/splitPdf';
import { planReceipts, type ReceiptPlan } from './batch/groupPages';
import PendingDrafts from './batch/PendingDrafts';
import { createPdfPageCache, processReceipt, type RecognitionOutcome } from './batch/processReceipt';
import { runQueue } from './batch/processQueue';
import SourceList, { type SourceEntry } from './batch/SourceList';
import { thumbnailUrl } from './batch/thumbnail';
import { useRepo } from './RepoContext';
import './forms.css';
import './receipt.css';
import './batch/batch.css';

const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
const isImage = (f: File) => f.type.startsWith('image/');

interface Item {
  plan: ReceiptPlan;
  name: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  recognition?: RecognitionOutcome;
}

const ITEM_TEXT: Record<'queued' | 'running' | 'failed', string> = {
  queued: 'batch.item.queued', running: 'batch.item.running', failed: 'batch.item.createFailed',
};
const DONE_TEXT: Record<RecognitionOutcome, string> = {
  done: 'batch.item.done', empty: 'batch.item.recognitionEmpty', failed: 'batch.item.recognitionFailed',
};

/** Choose many photos/PDFs, turn them into drafts one at a time, then confirm the drafts one after another. */
export default function BatchPage() {
  const { t } = useTranslation();
  const repo = useRepo();
  const [sources, setSources] = useState<SourceEntry[]>([]);
  const [unsupported, setUnsupported] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const urls = useRef(new Set<string>());
  const sourcesRef = useRef<SourceEntry[]>([]);
  sourcesRef.current = sources;
  const running = progress !== null;
  const nextId = useRef(0);
  /** Synchronous guard: a second click must not start a second run before state has updated. */
  const busy = useRef(false);

  useEffect(() => () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); }, []);

  const track = (url: string | null) => { if (url) urls.current.add(url); return url; };
  function release(entries: SourceEntry[]) {
    for (const e of entries) {
      for (const u of [e.thumb, ...e.pages.map((p) => p.thumb)]) {
        if (u) { URL.revokeObjectURL(u); urls.current.delete(u); }
      }
    }
  }

  async function addFile(file: File) {
    const id = `s${nextId.current++}`;
    if (isImage(file)) {
      setSources((s) => [...s, { id, file, kind: 'image', thumb: null, pages: [], loading: false, unreadable: false }]);
      const thumb = track(await thumbnailUrl(file));
      setSources((s) => (s.some((e) => e.id === id) ? s.map((e) => (e.id === id ? { ...e, thumb } : e)) : s));
      return;
    }
    setSources((s) => [...s, { id, file, kind: 'pdf', thumb: null, pages: [], loading: true, unreadable: false }]);
    let pages: SourceEntry['pages'] = [];
    let unreadable = false;
    try {
      const rendered = await splitPdf(file);
      if (rendered.length === 0) throw new Error('empty');
      pages = [];
      for (const p of rendered) pages.push({ page: p.page, thumb: track(await thumbnailUrl(p.image, true)), joinsPrevious: false });
    } catch {
      unreadable = true;
    }
    setSources((s) => s.map((e) => (e.id === id ? { ...e, pages, loading: false, unreadable } : e)));
  }

  async function onPick(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    const supported = files.filter((f) => isImage(f) || isPdf(f));
    setUnsupported(supported.length < files.length);
    if (items.length > 0 && items.every((i) => i.status === 'done')) setItems([]);
    for (const f of supported) await addFile(f);
  }

  function removeSource(id: string) {
    release(sources.filter((s) => s.id === id));
    setSources((s) => s.filter((x) => x.id !== id));
  }

  function setJoin(id: string, page: number, joins: boolean) {
    setSources((s) => s.map((e) => (e.id === id
      ? { ...e, pages: e.pages.map((p) => (p.page === page ? { ...p, joinsPrevious: joins } : p)) } : e)));
  }

  /** Runs the items strictly one after the other; a failing item does not stop the rest. */
  async function processItems(list: Item[]): Promise<boolean> {
    busy.current = true;
    setProgress({ current: 1, total: list.length });
    const bySource = new Map(sourcesRef.current.map((s) => [s.id, s]));
    const cache = createPdfPageCache();
    let rates: number[] = [];
    try { rates = await repo.listTaxRates(); } catch { /* defaults apply: nothing is split by rate */ }
    const patch = (key: string, change: Partial<Item>) =>
      setItems((all) => all.map((i) => (i.plan.key === key ? { ...i, ...change } : i)));
    let failures = 0;
    await runQueue(list, async (item) => {
      const source = bySource.get(item.plan.sourceId)!;
      const result = await processReceipt(item.plan, { id: source.id, file: source.file, kind: source.kind },
        { repo, rates, today: localIsoDate(), pdfCache: cache });
      patch(item.plan.key, { status: 'done', recognition: result.recognition });
      setRefresh((n) => n + 1);
    }, {
      onStart: (item, i) => { setProgress({ current: i + 1, total: list.length }); patch(item.plan.key, { status: 'running' }); },
      onError: (item) => { failures++; patch(item.plan.key, { status: 'failed' }); },
    });
    cache.clear();
    setProgress(null);
    busy.current = false;
    void (async () => { try { await disposeRecognizer(); } catch { /* worker already gone */ } })();
    return failures === 0;
  }

  async function createDrafts() {
    if (busy.current || items.length > 0) return;
    busy.current = true;
    const planned = planReceipts(sources, newUuid);
    const list: Item[] = planned.map((plan) => {
      const s = sources.find((x) => x.id === plan.sourceId)!;
      const name = plan.pages.length === 1 && s.pages.length > 1 ? t('batch.itemPage', { name: s.file.name, n: plan.pages[0] })
        : plan.pages.length > 1 ? t('batch.itemPages', { name: s.file.name, pages: plan.pages.join(', ') }) : s.file.name;
      return { plan, name, status: 'queued', recognition: undefined };
    });
    setItems(list);
    if (await processItems(list)) clearSources();
  }

  async function retryFailed() {
    if (busy.current) return;
    busy.current = true;
    const failed = items.filter((i) => i.status === 'failed');
    setItems((all) => all.map((i) => (i.status === 'failed' ? { ...i, status: 'queued' } : i)));
    if (await processItems(failed)) clearSources();
  }

  /** Once everything is stored as drafts the chosen files are no longer needed. */
  function clearSources() {
    release(sourcesRef.current);
    setSources([]);
  }

  // Once receipts are planned, their keys stay fixed: the selection is locked until every item is stored.
  const locked = running || items.some((i) => i.status !== 'done');
  const receiptCount = planReceipts(sources, () => '').length;
  const hasFailed = items.some((i) => i.status === 'failed');

  return (
    <div className="batch">
      <h1>{t('pages.batch')}</h1>
      <p><Link to="/erfassen">{t('batch.single')}</Link></p>
      <section className="panel" aria-labelledby="batch-choose">
        <h2 id="batch-choose">{t('batch.chooseTitle')}</h2>
        <p className="muted">{t('batch.intro')}</p>
        <label className="button file-button primary">
          {t('batch.chooseFiles')}
          <input type="file" multiple accept="image/*,application/pdf" disabled={locked} onChange={(e) => void onPick(e)} />
        </label>
        {unsupported && <p role="alert" className="error">{t('capture.unsupported')}</p>}
        <SourceList sources={sources} disabled={locked} onRemove={removeSource} onJoin={setJoin} />
        {sources.length > 0 && (
          <div className="batch-start">
            <p>{t('batch.receiptCount', { count: receiptCount })}</p>
            <button type="button" className="primary" disabled={locked || sources.some((s) => s.loading)}
              onClick={() => void createDrafts()}>
              {t('batch.createDrafts')}
            </button>
          </div>
        )}
        {progress && <p role="status" className="batch-progress">{t('batch.progress', progress)}</p>}
        {items.length > 0 && (
          <ul className="batch-items">
            {items.map((i) => (
              <li key={i.plan.key} className={i.status === 'failed' ? 'error' : undefined}>
                <span className="batch-item-name">{i.name}</span>
                <span className="muted">{t(i.status === 'done' ? DONE_TEXT[i.recognition ?? 'done'] : ITEM_TEXT[i.status])}</span>
              </li>
            ))}
          </ul>
        )}
        {hasFailed && !running && (
          <button type="button" onClick={() => void retryFailed()}>{t('batch.retry')}</button>
        )}
      </section>
      <PendingDrafts refreshKey={refresh} />
    </div>
  );
}

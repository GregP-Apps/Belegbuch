import { useEffect, useMemo, useRef, useState } from 'react';
import type { Repo } from '../data/repo';
import { newUuid } from '../data/uuid';
import { possibleDuplicate, suggestFromHistory } from '../domain/duplicates';
import type { Extracted } from '../domain/extract';
import { checkLine, formatCents, fromGross, parseAmount } from '../domain/money';
import type { Category, Cents, Line, Payer, Property, Receipt, ReceiptInput } from '../domain/types';

/** One editable line. Net and tax follow gross and rate until their text is overridden (non-null). */
export interface LineDraft {
  gross: string;
  netText: string | null;
  taxText: string | null;
  rate: number;
  categoryId: string;
  label: string;
}

export interface ResolvedLine {
  grossInvalid: boolean;
  netInvalid: boolean;
  taxInvalid: boolean;
  netCents: Cents | null;
  taxCents: Cents | null;
  grossCents: Cents | null;
  /** Set when gross, net and tax are all readable. */
  line: Line | null;
  mismatchCents: Cents | null;
}

/** Recognition result handed in by the capture page. */
export interface Recognition {
  status: 'running' | 'done' | 'failed';
  fields?: Extracted | null;
}

export interface FormData {
  payers: Payer[];
  properties: Property[];
  categories: Category[];
  rates: number[];
  history: Receipt[];
}

export type MissingItem = 'property' | 'payer' | 'invoiceDate' | 'paymentDate' | 'amount' | 'category';

export interface Fields {
  supplier: string;
  invoiceDate: string;
  invoiceNo: string;
  propertyId: string;
  payerId: string;
  paymentDate: string;
  paymentMethod: ReceiptInput['paymentMethod'];
  note: string;
}

/** Cents as the plain number a person would type, e.g. "286,40". */
export function centsToInput(c: Cents): string {
  return formatCents(c, 'de').replace(/[  ]€$/, '');
}

export function hasNothingRecognised(x: Extracted): boolean {
  return !x.supplier && !x.invoiceDate && !x.invoiceNo && x.lines.length === 0 && x.grossTotalCents === null;
}

function parseOptional(text: string): { value: Cents | null; invalid: boolean } {
  if (text.trim() === '') return { value: null, invalid: false };
  const value = parseAmount(text);
  return { value, invalid: value === null };
}

export function resolveLine(d: LineDraft): ResolvedLine {
  const gross = parseOptional(d.gross);
  const calc = gross.value !== null ? fromGross(gross.value, d.rate) : null;
  const net = d.netText !== null ? parseOptional(d.netText) : { value: calc?.netCents ?? null, invalid: false };
  const tax = d.taxText !== null ? parseOptional(d.taxText) : { value: calc?.taxCents ?? null, invalid: false };
  const ready = gross.value !== null && net.value !== null && tax.value !== null;
  const line: Line | null = ready
    ? { netCents: net.value!, taxRate: d.rate, taxCents: tax.value!, grossCents: gross.value!, categoryId: d.categoryId,
        ...(d.label.trim() ? { label: d.label.trim() } : {}) }
    : null;
  const check = line ? checkLine(line) : null;
  return {
    grossInvalid: gross.invalid, netInvalid: net.invalid, taxInvalid: tax.invalid,
    netCents: net.value, taxCents: tax.value, grossCents: gross.value, line,
    mismatchCents: check && !check.ok ? check.diffCents : null,
  };
}

function draftFromLine(l: Line): LineDraft {
  const calc = fromGross(l.grossCents, l.taxRate);
  return {
    gross: centsToInput(l.grossCents),
    netText: calc.netCents === l.netCents ? null : centsToInput(l.netCents),
    taxText: calc.taxCents === l.taxCents ? null : centsToInput(l.taxCents),
    rate: l.taxRate, categoryId: l.categoryId, label: l.label ?? '',
  };
}

const emptyLine = (rate: number): LineDraft => ({ gross: '', netText: null, taxText: null, rate, categoryId: '', label: '' });

export function defaultRate(rates: number[]): number {
  return rates.includes(20) ? 20 : (rates[0] ?? 0);
}

interface Options {
  repo: Repo;
  mode: 'create' | 'edit';
  initial?: Receipt;
  files: File[];
  recognition?: Recognition;
  /** Property and payer preselected while the receipt itself has none (e.g. a draft). */
  defaults?: { propertyId?: string; payerId?: string };
  data: FormData;
  onSaved: (r: Receipt) => void;
}

function initialFields(initial?: Receipt, defaults?: Options['defaults']): Fields {
  return {
    supplier: initial?.supplier ?? '', invoiceDate: initial?.invoiceDate ?? '', invoiceNo: initial?.invoiceNo ?? '',
    propertyId: initial?.propertyId || defaults?.propertyId || '', payerId: initial?.payerId || defaults?.payerId || '',
    paymentDate: initial?.paymentDate ?? '', paymentMethod: initial?.paymentMethod ?? '', note: initial?.note ?? '',
  };
}

/** Form state, recognition suggestions, validation and saving for ReceiptForm. */
export function useReceiptForm({ repo, mode, initial, files, recognition, defaults, data, onSaved }: Options) {
  const [fields, setFields] = useState<Fields>(() => initialFields(initial, defaults));
  const [paymentTouched, setPaymentTouched] = useState(
    () => !!initial && initial.paymentDate !== initial.invoiceDate,
  );
  const [lines, setLines] = useState<LineDraft[]>(() =>
    initial && initial.lines.length > 0 ? initial.lines.map(draftFromLine) : [emptyLine(defaultRate(data.rates))]);
  const [suggested, setSuggested] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const touched = useRef(new Set<string>());
  const savingRef = useRef(false);
  const clientKey = useRef(newUuid());
  const savedId = useRef<string | null>(null);
  const appliedRecognition = useRef<Extracted | null>(null);
  /** Lines whose tax rate was read from the receipt; history must not replace it. */
  const recognisedRates = useRef(new Set<string>());

  const markSuggested = (keys: string[]) =>
    setSuggested((prev) => new Set([...prev, ...keys]));
  /** The user has dealt with a field: its "suggestion" mark goes away. */
  const unmark = (key: string) =>
    setSuggested((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });

  function setField<K extends keyof Fields>(key: K, value: Fields[K]) {
    touched.current.add(key);
    unmark(key);
    setFields((f) => ({ ...f, [key]: value }));
  }
  function setPaymentDate(value: string) {
    setPaymentTouched(true);
    setField('paymentDate', value);
  }
  function setLine(index: number, patch: Partial<LineDraft>, key: string) {
    touched.current.add(`line${index}.${key}`);
    unmark(`line${index}.${key}`);
    setLines((ls) => ls.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }
  const addLine = () => setLines((ls) => [...ls, emptyLine(ls[ls.length - 1]?.rate ?? defaultRate(data.rates))]);
  const removeLine = (index: number) => setLines((ls) => ls.filter((_, i) => i !== index));

  // Recognition: fill only what is still empty and untouched, and mark it as a suggestion.
  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;
  const linesRef = useRef(lines);
  linesRef.current = lines;
  useEffect(() => {
    const x = recognition?.fields;
    if (!x || appliedRecognition.current === x) return;
    appliedRecognition.current = x;
    const marks: string[] = [];
    const patch: Partial<Fields> = {};
    const current = fieldsRef.current;
    for (const key of ['supplier', 'invoiceDate', 'invoiceNo'] as const) {
      const value = x[key];
      if (value && !touched.current.has(key) && current[key] === '') { patch[key] = value; marks.push(key); }
    }
    if (Object.keys(patch).length > 0) setFields((f) => ({ ...f, ...patch }));

    const untouchedLines = ![...touched.current].some((k) => k.startsWith('line')) && linesRef.current.every((l) => l.gross === '');
    if (untouchedLines) {
      const fallbackRate = defaultRate(data.rates);
      const found = x.lines.filter((l) => data.rates.includes(l.taxRate));
      const drafts: LineDraft[] = found.map((l) => ({
        ...emptyLine(l.taxRate),
        gross: l.grossCents !== null ? centsToInput(l.grossCents) : '',
      }));
      if (drafts.length === 1 && drafts[0].gross === '' && x.grossTotalCents !== null) {
        drafts[0].gross = centsToInput(x.grossTotalCents);
      }
      if (drafts.length === 0 && x.grossTotalCents !== null) {
        drafts.push({ ...emptyLine(fallbackRate), gross: centsToInput(x.grossTotalCents) });
      }
      if (drafts.length > 0) {
        setLines(drafts);
        drafts.forEach((d, i) => {
          if (d.gross) marks.push(`line${i}.gross`);
          if (found.length > 0) { marks.push(`line${i}.rate`); recognisedRates.current.add(`line${i}.rate`); }
        });
      }
    }
    markSuggested(marks);
  }, [recognition?.fields, data.rates]);

  // A known supplier suggests the last category and tax rate (first line, only while still unchosen).
  useEffect(() => {
    const first = linesRef.current[0];
    if (!first || first.categoryId !== '') return;
    const s = suggestFromHistory(fields.supplier, data.history);
    if (!s || !data.categories.some((c) => c.id === s.categoryId && c.active)) return;
    const keepRate = touched.current.has('line0.rate') || recognisedRates.current.has('line0.rate') || !data.rates.includes(s.taxRate);
    const marks = ['line0.category'];
    if (!keepRate) marks.push('line0.rate');
    setLines((ls) => ls.map((l, i) => (i === 0 ? { ...l, categoryId: s.categoryId, rate: keepRate ? l.rate : s.taxRate } : l)));
    markSuggested(marks);
  }, [fields.supplier, data.history, data.categories, data.rates]);

  const effectivePaymentDate = paymentTouched ? fields.paymentDate : fields.invoiceDate;
  const resolved = useMemo(() => lines.map(resolveLine), [lines]);
  const allLines = resolved.every((r) => r.line !== null);
  const totalGross = allLines ? resolved.reduce((s, r) => s + r.grossCents!, 0) : null;

  const missing: MissingItem[] = [];
  if (!fields.propertyId) missing.push('property');
  if (!fields.payerId) missing.push('payer');
  if (!fields.invoiceDate) missing.push('invoiceDate');
  if (!effectivePaymentDate) missing.push('paymentDate');
  if (!allLines) missing.push('amount');
  if (lines.some((l) => l.categoryId === '')) missing.push('category');

  const duplicate = useMemo(() => {
    if (totalGross === null || !fields.invoiceDate) return null;
    const others = data.history.filter((r) => r.id !== initial?.id && r.id !== savedId.current);
    return possibleDuplicate({ supplier: fields.supplier, invoiceDate: fields.invoiceDate, grossCents: totalGross }, others);
  }, [totalGross, fields.supplier, fields.invoiceDate, data.history, initial?.id]);

  async function save() {
    if (savingRef.current || missing.length > 0) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    const input: ReceiptInput = {
      ...fields,
      supplier: fields.supplier.trim(),
      paymentDate: effectivePaymentDate,
      status: initial?.status === 'checked' ? 'checked' : 'unchecked',
      lines: resolved.map((r) => r.line!),
    };
    try {
      const saved = mode === 'edit' && initial
        ? await repo.updateReceipt(initial.id, input)
        : await repo.createReceipt(input, files, clientKey.current);
      savedId.current = saved.id;
      onSaved(saved);
    } catch (e) {
      setSaveError(e instanceof Error && e.message === 'forbidden' ? 'detail.forbidden' : 'common.saveFailed');
      savingRef.current = false;
      setSaving(false);
    }
  }

  return {
    fields, setField, paymentDate: effectivePaymentDate, setPaymentDate,
    lines, resolved, setLine, addLine, removeLine,
    suggested, unmark, missing, duplicate, saving, saveError, save,
  };
}

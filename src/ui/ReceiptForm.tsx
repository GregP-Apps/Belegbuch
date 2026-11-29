import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { Category, Payer, Property, Receipt } from '../domain/types';
import { Field, describedBy } from './FormField';
import LinesEditor from './LinesEditor';
import { useRepo, useUser } from './RepoContext';
import { hasNothingRecognised, useReceiptForm, type FormData, type MissingItem, type Recognition } from './useReceiptForm';
import './forms.css';
import './receipt.css';

export type { Recognition } from './useReceiptForm';

interface Props {
  mode: 'create' | 'edit';
  /** The receipt to change (edit mode). */
  initial?: Receipt;
  /** Files uploaded with a new receipt; unchanged in edit mode. */
  files: File[];
  recognition?: Recognition;
  /** Property and payer preselected while `initial` has none (a draft being confirmed). */
  defaults?: { propertyId?: string; payerId?: string };
  onSaved: (receipt: Receipt) => void;
}

const MISSING_LABEL: Record<MissingItem, string> = {
  property: 'receipt.property', payer: 'receipt.payer', invoiceDate: 'receipt.invoiceDate',
  paymentDate: 'receipt.paymentDate',
  amount: 'receipt.gross', category: 'receipt.category',
};

/** Large radio-style tap targets for a short list (property, payer). */
function ChoiceGroup(props: {
  name: string; label: string; items: { id: string; name: string }[]; value: string; onChange: (id: string) => void;
}) {
  const labelId = `${props.name}-label`;
  return (
    <div className="field">
      <span id={labelId} className="field-label">{props.label}</span>
      <div role="radiogroup" aria-labelledby={labelId} className="choices">
        {props.items.map((item) => (
          <label key={item.id} className="choice">
            <input type="radio" name={props.name} value={item.id} checked={props.value === item.id}
              onChange={() => props.onChange(item.id)} />
            <span>{item.name}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

function useFormData(): { data: FormData | null; failed: boolean } {
  const repo = useRepo();
  const [data, setData] = useState<FormData | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      repo.listPayers(), repo.listProperties(), repo.listCategories(), repo.listTaxRates(), repo.listReceipts(),
    ]).then(
      ([payers, properties, categories, rates, history]) => {
        if (!cancelled) setData({ payers, properties, categories, rates, history });
      },
      () => { if (!cancelled) setFailed(true); },
    );
    return () => { cancelled = true; };
  }, [repo]);
  return { data, failed };
}

/** Capture and edit form for one receipt. Nothing recognised is saved until the user presses save. */
export default function ReceiptForm(props: Props) {
  const { t } = useTranslation();
  const { data, failed } = useFormData();
  if (failed) return <p role="alert" className="error">{t('common.loadFailed')}</p>;
  if (!data) return <p role="status">{t('common.loading')}</p>;
  return <LoadedForm {...props} data={data} />;
}

function RecognitionNote({ recognition }: { recognition?: Recognition }) {
  const { t } = useTranslation();
  if (!recognition) return null;
  let key: string;
  if (recognition.status === 'running') key = 'capture.recognizing';
  else if (recognition.status === 'failed') key = 'capture.recognitionFailed';
  else if (!recognition.fields || hasNothingRecognised(recognition.fields)) key = 'capture.recognitionEmpty';
  else key = 'capture.recognitionDone';
  return <p role="status" className="muted">{t(key)}</p>;
}

function LoadedForm({ data, ...props }: Props & { data: FormData }) {
  const { t } = useTranslation();
  const repo = useRepo();
  const { lang } = useUser();
  const form = useReceiptForm({ repo, data, ...props });
  const { fields, suggested } = form;
  const sug = (k: string) => suggested.has(k);
  const mark = (k: string) => (sug(k) ? 'suggested' : undefined);
  const missingText = form.missing.map((m) => t(MISSING_LABEL[m])).join(', ');
  const textField = (key: 'supplier' | 'invoiceNo', label: string) => (
    <Field id={`rf-${key}`} label={label} suggested={sug(key)}>
      <input id={`rf-${key}`} type="text" value={fields[key]} className={mark(key)}
        aria-describedby={describedBy(`rf-${key}`, sug(key), false)}
        onChange={(e) => form.setField(key, e.target.value)} onBlur={() => form.unmark(key)} />
    </Field>
  );

  return (
    <form className="receipt-form" noValidate onSubmit={(e) => { e.preventDefault(); void form.save(); }}>
      <RecognitionNote recognition={props.recognition} />
      {props.mode === 'create' && props.files.length === 0 && <p className="muted">{t('capture.noFile')}</p>}

      {textField('supplier', t('receipt.supplier'))}
      <Field id="rf-invoiceDate" label={t('receipt.invoiceDate')} suggested={sug('invoiceDate')}>
        <input id="rf-invoiceDate" type="date" value={fields.invoiceDate} className={mark('invoiceDate')}
          aria-describedby={describedBy('rf-invoiceDate', sug('invoiceDate'), false)}
          onChange={(e) => form.setField('invoiceDate', e.target.value)} onBlur={() => form.unmark('invoiceDate')} />
      </Field>
      {textField('invoiceNo', t('receipt.invoiceNo'))}

      <ChoiceGroup name="rf-property" label={t('receipt.property')} value={fields.propertyId}
        items={data.properties.filter((p: Property) => p.active || p.id === fields.propertyId)}
        onChange={(id) => form.setField('propertyId', id)} />
      <ChoiceGroup name="rf-payer" label={t('receipt.payer')} value={fields.payerId}
        items={data.payers.filter((p: Payer) => p.active || p.id === fields.payerId)}
        onChange={(id) => form.setField('payerId', id)} />

      <LinesEditor idPrefix="rf-line" lines={form.lines} resolved={form.resolved} rates={data.rates} lang={lang}
        categories={data.categories as Category[]} suggested={suggested}
        onChange={form.setLine} onLeave={form.unmark} onAdd={form.addLine} onRemove={form.removeLine} />

      {form.duplicate && (
        <p role="status" className="warning">
          {t('receipt.duplicate')} <Link to={`/belege/${form.duplicate.id}`}>{t('receipt.duplicateLink')}</Link>
        </p>
      )}

      <Field id="rf-paymentDate" label={t('receipt.paymentDate')}>
        <input id="rf-paymentDate" type="date" value={form.paymentDate} onChange={(e) => form.setPaymentDate(e.target.value)} />
      </Field>
      <Field id="rf-paymentMethod" label={t('receipt.paymentMethod')}>
        <select id="rf-paymentMethod" value={fields.paymentMethod}
          onChange={(e) => form.setField('paymentMethod', e.target.value as typeof fields.paymentMethod)}>
          <option value="">{t('receipt.methodNone')}</option>
          <option value="cash">{t('receipt.methodCash')}</option>
          <option value="card">{t('receipt.methodCard')}</option>
          <option value="transfer">{t('receipt.methodTransfer')}</option>
        </select>
      </Field>
      <Field id="rf-note" label={t('receipt.note')}>
        <input id="rf-note" type="text" value={fields.note} onChange={(e) => form.setField('note', e.target.value)} />
      </Field>

      {form.missing.length > 0 && (
        <p id="rf-missing" className="muted">{t('receipt.missingIntro', { items: missingText })}</p>
      )}
      {form.saveError && <p role="alert" className="error">{t(form.saveError)}</p>}
      <div className="actions">
        <button type="submit" className="primary" disabled={form.saving || form.missing.length > 0}
          aria-describedby={form.missing.length > 0 ? 'rf-missing' : undefined}>
          {form.saving ? t('receipt.saving') : t('common.save')}
        </button>
      </div>
    </form>
  );
}

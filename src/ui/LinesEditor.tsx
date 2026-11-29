import { useTranslation } from 'react-i18next';
import { formatCents, sumLines } from '../domain/money';
import type { Category, Lang } from '../domain/types';
import { Field, describedBy } from './FormField';
import { centsToInput, type LineDraft, type ResolvedLine } from './useReceiptForm';

interface Props {
  idPrefix: string;
  lines: LineDraft[];
  resolved: ResolvedLine[];
  categories: Category[];
  rates: number[];
  lang: Lang;
  suggested: ReadonlySet<string>;
  onChange: (index: number, patch: Partial<LineDraft>, key: string) => void;
  /** Called when a control loses focus: a suggestion that was only looked at counts as confirmed. */
  onLeave: (key: string) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
}

/** One line per tax rate / category: gross and rate in, net and tax calculated but overridable. */
export default function LinesEditor(p: Props) {
  const { t } = useTranslation();
  const valid = p.resolved.flatMap((r) => (r.line ? [r.line] : []));
  const sum = sumLines(valid);
  const fmt = (c: number) => formatCents(c, p.lang);

  return (
    <div>
      {p.lines.map((d, i) => {
        const r = p.resolved[i];
        const id = `${p.idPrefix}-${i}`;
        const key = (k: string) => `line${i}.${k}`;
        const sug = (k: string) => p.suggested.has(key(k));
        const change = (patch: Partial<LineDraft>, k: string) => p.onChange(i, patch, k);
        const amountError = (invalid: boolean) => (invalid ? t('receipt.amountInvalid') : undefined);
        const options = p.categories.filter((c) => c.active || c.id === d.categoryId);
        return (
          <fieldset key={i} className="line">
            <legend>{t('receipt.lineTitle', { n: i + 1 })}</legend>
            <div className="line-grid">
              <Field id={`${id}-gross`} label={t('receipt.gross')} suggested={sug('gross')} error={amountError(r.grossInvalid)}>
                <input id={`${id}-gross`} type="text" inputMode="decimal" autoComplete="off" value={d.gross}
                  className={sug('gross') ? 'suggested' : undefined}
                  aria-invalid={r.grossInvalid ? 'true' : undefined}
                  aria-describedby={describedBy(`${id}-gross`, sug('gross'), r.grossInvalid)}
                  onChange={(e) => change({ gross: e.target.value }, 'gross')}
                  onBlur={() => p.onLeave(key('gross'))} />
              </Field>
              <Field id={`${id}-rate`} label={t('receipt.rate')} suggested={sug('rate')}>
                <select id={`${id}-rate`} value={String(d.rate)} className={sug('rate') ? 'suggested' : undefined}
                  aria-describedby={describedBy(`${id}-rate`, sug('rate'), false)}
                  onChange={(e) => change({ rate: Number(e.target.value) }, 'rate')}
                  onBlur={() => p.onLeave(key('rate'))}>
                  {p.rates.map((rate) => <option key={rate} value={rate}>{`${rate} ${t('units.percent')}`}</option>)}
                </select>
              </Field>
              <Field id={`${id}-net`} label={t('receipt.net')} error={amountError(r.netInvalid)}>
                <input id={`${id}-net`} type="text" inputMode="decimal" autoComplete="off"
                  value={d.netText ?? (r.netCents !== null ? centsToInput(r.netCents) : '')}
                  aria-invalid={r.netInvalid ? 'true' : undefined}
                  aria-describedby={describedBy(`${id}-net`, false, r.netInvalid)}
                  onChange={(e) => change({ netText: e.target.value }, 'net')} />
              </Field>
              <Field id={`${id}-tax`} label={t('receipt.tax')} error={amountError(r.taxInvalid)}>
                <input id={`${id}-tax`} type="text" inputMode="decimal" autoComplete="off"
                  value={d.taxText ?? (r.taxCents !== null ? centsToInput(r.taxCents) : '')}
                  aria-invalid={r.taxInvalid ? 'true' : undefined}
                  aria-describedby={describedBy(`${id}-tax`, false, r.taxInvalid)}
                  onChange={(e) => change({ taxText: e.target.value }, 'tax')} />
              </Field>
            </div>
            {r.mismatchCents !== null && (
              <p role="status" className="warning">{t('receipt.mismatch', { diff: fmt(r.mismatchCents) })}</p>
            )}
            <Field id={`${id}-category`} label={t('receipt.category')} suggested={sug('category')}>
              <select id={`${id}-category`} value={d.categoryId} className={sug('category') ? 'suggested' : undefined}
                aria-describedby={describedBy(`${id}-category`, sug('category'), false)}
                onChange={(e) => change({ categoryId: e.target.value }, 'category')}
                onBlur={() => p.onLeave(key('category'))}>
                <option value="">{t('receipt.categoryChoose')}</option>
                {options.map((c) => <option key={c.id} value={c.id}>{p.lang === 'ru' ? c.nameRu : c.nameDe}</option>)}
              </select>
            </Field>
            {p.lines.length > 1 && (
              <Field id={`${id}-label`} label={t('receipt.lineLabel')}>
                <input id={`${id}-label`} type="text" value={d.label} onChange={(e) => change({ label: e.target.value }, 'label')} />
              </Field>
            )}
            {p.lines.length > 1 && (
              <button type="button" onClick={() => p.onRemove(i)}>{t('receipt.removeLine', { n: i + 1 })}</button>
            )}
          </fieldset>
        );
      })}
      {p.lines.length > 1 && (
        <p className="sum">{t('receipt.sum', { gross: fmt(sum.grossCents), net: fmt(sum.netCents), tax: fmt(sum.taxCents) })}</p>
      )}
      <button type="button" onClick={p.onAdd}>{t('receipt.split')}</button>
    </div>
  );
}

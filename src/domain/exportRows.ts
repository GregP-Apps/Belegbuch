import i18n from 'i18next';
import type { Category, Cents, FileRef, Lang, Payer, Property, Receipt } from './types';

export interface ExportRow {
  seqNo: number; paymentDate: string; invoiceDate: string; supplier: string; invoiceNo: string;
  property: string; payer: string; category: string; bookingClass: string;
  netCents: Cents; taxRate: number; taxCents: Cents; grossCents: Cents;
  paymentMethod: string; status: string; note: string; fileNames: string;
}

export interface ExportContext {
  payers: Payer[]; properties: Property[]; categories: Category[]; lang: Lang;
  /** Files that could not be fetched: left out of `fileNames`; numbering of the others is unchanged. */
  skipFileIds?: ReadonlySet<string>;
}

const UMLAUTS: Record<string, string> = {
  'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'ß': 'ss', 'Ä': 'Ae', 'Ö': 'Oe', 'Ü': 'Ue', 'ẞ': 'SS',
};
const CYRILLIC: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k',
  л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts',
  ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};
const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf',
};
const SUPPLIER_MAX = 40;

function transliterate(s: string): string {
  let out = '';
  for (const ch of s) {
    const lower = ch.toLowerCase();
    if (UMLAUTS[ch] !== undefined) out += UMLAUTS[ch];
    else if (CYRILLIC[lower] !== undefined) {
      const latin = CYRILLIC[lower];
      out += ch === lower ? latin : latin.charAt(0).toUpperCase() + latin.slice(1);
    } else out += ch;
  }
  return out;
}

function supplierSlug(supplier: string): string {
  const slug = transliterate(supplier)
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, SUPPLIER_MAX)
    .replace(/_+$/, '');
  return slug || 'Beleg';
}

function extensionOf(f: FileRef): string {
  const fromName = /\.([A-Za-z0-9]+)$/.exec(f.name)?.[1]?.toLowerCase();
  const ext = fromName ?? MIME_EXT[f.mime.toLowerCase()] ?? 'bin';
  return ext === 'jpeg' ? 'jpg' : ext;
}

/** "0042_2026-11-14_Hornbach_1.jpg"; `index` is the 1-based position of the file in the receipt. */
export function exportFileName(r: Receipt, f: FileRef, index: number): string {
  const seq = String(r.seqNo).padStart(4, '0');
  const date = r.paymentDate.replace(/[^0-9-]/g, '');
  return `${seq}_${date}_${supplierSlug(r.supplier)}_${index}.${extensionOf(f)}`;
}

const byPaymentDateThenSeq = (a: Receipt, b: Receipt) =>
  a.paymentDate.localeCompare(b.paymentDate) || a.seqNo - b.seqNo;

/** One row per receipt line; drafts and deleted receipts are skipped. */
export function buildExportRows(receipts: Receipt[], ctx: ExportContext): ExportRow[] {
  const t = i18n.getFixedT(ctx.lang);
  const methodKey = { cash: 'methodCash', card: 'methodCard', transfer: 'methodTransfer' } as const;
  const rows: ExportRow[] = [];

  for (const r of [...receipts].sort(byPaymentDateThenSeq)) {
    if (r.deletedAt || r.status === 'draft') continue;
    const fileNames = r.files
      .map((f, i) => ({ f, i }))
      .filter(({ f }) => !ctx.skipFileIds?.has(f.id))
      .map(({ f, i }) => exportFileName(r, f, i + 1))
      .join('; ');
    const base = {
      seqNo: r.seqNo, paymentDate: r.paymentDate, invoiceDate: r.invoiceDate, supplier: r.supplier,
      invoiceNo: r.invoiceNo,
      property: ctx.properties.find((p) => p.id === r.propertyId)?.name ?? r.propertyId,
      payer: ctx.payers.find((p) => p.id === r.payerId)?.name ?? r.payerId,
      paymentMethod: r.paymentMethod ? t(`receipt.${methodKey[r.paymentMethod]}`) : '',
      status: t(`status.${r.status}`), note: r.note, fileNames,
    };
    for (const l of r.lines) {
      const c = ctx.categories.find((x) => x.id === l.categoryId);
      rows.push({
        ...base,
        category: c ? (ctx.lang === 'ru' ? c.nameRu : c.nameDe) : l.categoryId,
        bookingClass: c?.bookingClass ?? '',
        netCents: l.netCents, taxRate: l.taxRate, taxCents: l.taxCents, grossCents: l.grossCents,
      });
    }
  }
  return rows;
}

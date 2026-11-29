import i18n from 'i18next';
import type { ExportContext, ExportRow } from '../domain/exportRows';
import type { Cents, Lang, Stats, Totals } from '../domain/types';

export interface MissingFiles { seqNo: number; supplier: string; fileNames: string[] }
export interface WorkbookOptions {
  /** Same receipts on a net basis; the summary sheet shows gross and net side by side. */
  netStats?: Stats;
  /** Receipts whose files could not be fetched; adds the third sheet. */
  missingFiles?: MissingFiles[];
}

const AMOUNT_FORMAT = '#,##0.00';
const DATE_FORMAT = 'dd.mm.yyyy';
/** Whole cents to euros; division is exact to the cent for any realistic amount. */
const euros = (c: Cents) => c / 100;

function toDate(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
}

/** Builds the workbook: sheet 1 one row per receipt line, sheet 2 sums, optional sheet 3 notes. */
export async function buildWorkbook(
  rows: ExportRow[], stats: Stats, ctx: Pick<ExportContext, 'payers' | 'properties' | 'categories'>,
  lang: Lang, options: WorkbookOptions = {},
): Promise<Blob> {
  const ExcelJS = (await import('exceljs')).default;
  const t = i18n.getFixedT(lang);
  const wb = new ExcelJS.Workbook();

  // Sheet 1: one row per receipt line.
  const ws = wb.addWorksheet(t('export.sheet.receipts'), { views: [{ state: 'frozen', ySplit: 1 }] });
  const cols: [string, number, boolean?][] = [
    ['seqNo', 7], ['paymentDate', 14], ['invoiceDate', 14], ['supplier', 24], ['invoiceNo', 16], ['property', 28],
    ['payer', 14], ['category', 24], ['bookingClass', 14], ['net', 12], ['taxRate', 12], ['tax', 12], ['gross', 12],
    ['paymentMethod', 14], ['status', 12], ['note', 30], ['fileNames', 50],
  ];
  ws.columns = cols.map(([key, width]) => ({ header: t(`export.col.${key}`), key, width }));
  ws.getRow(1).font = { bold: true };

  for (const r of rows) {
    const row = ws.addRow({
      seqNo: r.seqNo, paymentDate: toDate(r.paymentDate), invoiceDate: toDate(r.invoiceDate),
      supplier: r.supplier, invoiceNo: r.invoiceNo, property: r.property, payer: r.payer,
      category: r.category, bookingClass: r.bookingClass, net: euros(r.netCents), taxRate: r.taxRate,
      tax: euros(r.taxCents), gross: euros(r.grossCents), paymentMethod: r.paymentMethod,
      status: r.status, note: r.note, fileNames: r.fileNames,
    });
    row.getCell('paymentDate').numFmt = DATE_FORMAT;
    row.getCell('invoiceDate').numFmt = DATE_FORMAT;
    for (const k of ['net', 'tax', 'gross']) row.getCell(k).numFmt = AMOUNT_FORMAT;
  }

  if (rows.length > 0) {
    const last = rows.length + 1;
    const total = ws.addRow({});
    total.getCell('seqNo').value = t('export.total');
    const sums: [string, 'netCents' | 'taxCents' | 'grossCents'][] = [
      ['net', 'netCents'], ['tax', 'taxCents'], ['gross', 'grossCents'],
    ];
    for (const [key, field] of sums) {
      const cell = total.getCell(key);
      const letter = ws.getColumn(key).letter;
      cell.value = { formula: `SUM(${letter}2:${letter}${last})`, result: euros(rows.reduce((s, r) => s + r[field], 0)) };
      cell.numFmt = AMOUNT_FORMAT;
    }
    total.font = { bold: true };
  }

  // Sheet 2: sums of what was paid.
  const sums = wb.addWorksheet(t('export.sheet.totals'));
  sums.columns = [{ width: 32 }, { width: 18 }, { width: 14 }, { width: 14 }];
  const net = options.netStats;
  const section = (title: string, labels: string[]) => {
    sums.addRow([]);
    sums.addRow([title]).font = { bold: true };
    sums.addRow([...labels, t('export.totals.gross'), t('export.totals.net')]).font = { bold: true };
  };
  const amounts = (g: Cents, n: Cents | undefined): number[] => [euros(g), euros(n ?? 0)];
  const addAmounts = (labels: string[], g: Cents, n: Cents | undefined) => {
    const row = sums.addRow([...labels, ...amounts(g, n)]);
    for (let i = labels.length + 1; i <= labels.length + 2; i++) row.getCell(i).numFmt = AMOUNT_FORMAT;
  };

  sums.addRow(['', t('export.totals.gross'), t('export.totals.net')]).font = { bold: true };
  addAmounts([t('export.totals.overall')], stats.all.total, net?.all.total);

  const propName = (id: string) => ctx.properties.find((p) => p.id === id)?.name ?? id;
  const payerName = (id: string) => ctx.payers.find((p) => p.id === id)?.name ?? id;
  const byName = (a: [string, unknown], b: [string, unknown]) => a[0].localeCompare(b[0], lang);
  const propertyIds = Object.keys(stats.byProperty);
  const sortedProps = propertyIds.map((id) => [propName(id), id] as [string, string]).sort(byName);

  section(t('export.totals.byProperty'), [t('export.col.property')]);
  for (const [name, id] of sortedProps) addAmounts([name], stats.byProperty[id].total, net?.byProperty[id]?.total);

  section(t('export.totals.byPropertyPayer'), [t('export.col.property'), t('export.col.payer')]);
  for (const [name, id] of sortedProps) {
    const t1: Totals = stats.byProperty[id];
    const t2: Totals | undefined = net?.byProperty[id];
    for (const [pn, pid] of Object.keys(t1.byPayer).map((x) => [payerName(x), x] as [string, string]).sort(byName)) {
      addAmounts([name, pn], t1.byPayer[pid], t2?.byPayer[pid]);
    }
  }

  section(t('export.totals.byCategory'), [t('export.col.category'), t('export.col.bookingClass')]);
  const catLabel = (id: string) => {
    const c = ctx.categories.find((x) => x.id === id);
    return [c ? (lang === 'ru' ? c.nameRu : c.nameDe) : id, c?.bookingClass ?? ''];
  };
  for (const id of Object.keys(stats.all.byCategory).sort((a, b) => catLabel(a)[0].localeCompare(catLabel(b)[0], lang))) {
    addAmounts(catLabel(id), stats.all.byCategory[id], net?.all.byCategory[id]);
  }

  section(t('export.totals.byYear'), [t('export.totals.year')]);
  for (const year of Object.keys(stats.all.byYear).sort()) addAmounts([year], stats.all.byYear[year], net?.all.byYear[year]);

  // Sheet 3: receipts whose files are missing from the package.
  if (options.missingFiles && options.missingFiles.length > 0) {
    const notes = wb.addWorksheet(t('export.sheet.notes'));
    notes.columns = [{ width: 8 }, { width: 28 }, { width: 70 }];
    notes.addRow([t('export.notes.intro')]).font = { bold: true };
    notes.addRow([t('export.col.seqNo'), t('export.col.supplier'), t('export.notes.files')]).font = { bold: true };
    for (const m of options.missingFiles) notes.addRow([m.seqNo, m.supplier, m.fileNames.join('; ')]);
  }

  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

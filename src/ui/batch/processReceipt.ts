import type { Repo } from '../../data/repo';
import { extractFields, type Extracted } from '../../domain/extract';
import { fromGross } from '../../domain/money';
import type { Line, Receipt, ReceiptInput } from '../../domain/types';
import { prepareImage } from '../../ocr/prepareImage';
import { recognize } from '../../ocr/recognize';
import { splitPdf } from '../../ocr/splitPdf';
import { hasNothingRecognised } from '../useReceiptForm';
import type { ReceiptPlan } from './groupPages';

export type RecognitionOutcome = 'done' | 'empty' | 'failed';

export interface PlannedSource { id: string; file: File; kind: 'image' | 'pdf' }

export interface ProcessResult { receipt: Receipt; recognition: RecognitionOutcome }

type PdfPages = Awaited<ReturnType<typeof splitPdf>>;

/** Rendered pages of the PDF being worked on; only the latest one is kept, so memory stays bounded. */
export function createPdfPageCache() {
  let current: { file: File; pages: Promise<PdfPages> } | null = null;
  return {
    get(file: File): Promise<PdfPages> {
      if (current?.file !== file) current = { file, pages: splitPdf(file) };
      return current.pages;
    },
    clear() { current = null; },
  };
}
export type PdfPageCache = ReturnType<typeof createPdfPageCache>;

const baseName = (name: string) => name.replace(/\.[^.]*$/, '');
const jpegFile = (blob: Blob, name: string) => new File([blob], `${name}.jpg`, { type: 'image/jpeg' });

/** Recognised lines as draft lines; the category is chosen when the draft is confirmed. */
export function draftLines(x: Extracted, rates: number[]): Line[] {
  const lines: Line[] = [];
  for (const l of x.lines) {
    if (l.grossCents === null || !rates.includes(l.taxRate)) continue;
    const calc = fromGross(l.grossCents, l.taxRate);
    lines.push({
      grossCents: l.grossCents, taxRate: l.taxRate,
      netCents: l.netCents ?? calc.netCents, taxCents: l.taxCents ?? calc.taxCents, categoryId: '',
    });
  }
  if (lines.length === 0 && x.grossTotalCents !== null) {
    const rate = rates.includes(20) ? 20 : (rates[0] ?? 0);
    const calc = fromGross(x.grossTotalCents, rate);
    lines.push({ grossCents: x.grossTotalCents, taxRate: rate, netCents: calc.netCents, taxCents: calc.taxCents, categoryId: '' });
  }
  return lines;
}

export function draftInput(x: Extracted | null, rates: number[]): ReceiptInput {
  const invoiceDate = x?.invoiceDate ?? '';
  return {
    supplier: x?.supplier ?? '', invoiceDate, invoiceNo: x?.invoiceNo ?? '', propertyId: '', payerId: '',
    // The payment date follows the invoice date until someone changes it.
    paymentDate: invoiceDate, paymentMethod: '', note: '', status: 'draft',
    lines: x ? draftLines(x, rates) : [],
  };
}

interface Gathered { files: File[]; texts: string[]; failed: boolean }

async function gatherImage(source: PlannedSource): Promise<Gathered> {
  let jpeg: Blob;
  try {
    jpeg = await prepareImage(source.file);
  } catch {
    // Not decodable here: keep the original so nothing is lost.
    return { files: [source.file], texts: [], failed: true };
  }
  try {
    return { files: [jpegFile(jpeg, baseName(source.file.name))], texts: [await recognize(jpeg)], failed: false };
  } catch {
    return { files: [jpegFile(jpeg, baseName(source.file.name))], texts: [], failed: true };
  }
}

async function gatherPdf(source: PlannedSource, plan: ReceiptPlan, cache: PdfPageCache): Promise<Gathered> {
  let all: PdfPages;
  try {
    all = await cache.get(source.file);
  } catch {
    return { files: [source.file], texts: [], failed: true };
  }
  const chosen = plan.pages.flatMap((n) => all.filter((p) => p.page === n));
  if (chosen.length === 0) return { files: [source.file], texts: [], failed: true };
  const base = baseName(source.file.name);
  const texts: string[] = [];
  let failures = 0;
  for (const page of chosen) {
    try {
      texts.push(await recognize({ text: page.text, image: page.image }));
    } catch {
      failures++;
    }
  }
  // The rendered pages come first (thumbnail and on-screen preview), the PDF last: the scan with its
  // text layer is the better evidence. A receipt cut out of a longer PDF keeps the whole original for
  // now (cutting out its page range needs a PDF writer that is not part of the app yet).
  return {
    files: [...chosen.map((p) => jpegFile(p.image, `${base}-${p.page}`)), source.file],
    texts, failed: failures > 0 && texts.length === 0,
  };
}

/** Recognises one planned receipt and stores it as a draft with its file(s). Recognition problems never lose the file. */
export async function processReceipt(
  plan: ReceiptPlan, source: PlannedSource,
  deps: { repo: Repo; rates: number[]; today: string; pdfCache: PdfPageCache },
): Promise<ProcessResult> {
  const gathered = source.kind === 'pdf'
    ? await gatherPdf(source, plan, deps.pdfCache)
    : await gatherImage(source);
  const text = gathered.texts.join('\n');
  const extracted = text ? extractFields(text, deps.today, deps.rates) : null;
  const nothing = !extracted || hasNothingRecognised(extracted);
  const receipt = await deps.repo.createReceipt(draftInput(extracted, deps.rates), gathered.files, plan.key);
  return { receipt, recognition: gathered.failed ? 'failed' : nothing ? 'empty' : 'done' };
}

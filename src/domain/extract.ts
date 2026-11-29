import { parseAmount } from './money';
import type { Cents } from './types';

export interface ExtractedLine {
  taxRate: number;
  netCents: Cents | null;
  taxCents: Cents | null;
  grossCents: Cents | null;
}

export interface Extracted {
  supplier: string | null;
  /** ISO yyyy-mm-dd */
  invoiceDate: string | null;
  invoiceNo: string | null;
  lines: ExtractedLine[];
  grossTotalCents: Cents | null;
}

const MIN_DATE = '2000-01-01';

// d.m.yy, d.m.yyyy or yyyy-mm-dd, not glued to other digits (phone numbers, IBAN, UID).
const DATE_RE = /(?<![\d.])(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})(?![\d])|(?<![\d-])(\d{4})-(\d{2})-(\d{2})(?!\d)/g;
// Amounts always carry decimals, so quantities, years, phone numbers and IDs never match.
const AMOUNT_RE = /(?<![\d.,])(?:\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2}|\d+\.\d{2})(?![\d])/g;
const PERCENT_RE = /\d+(?:[.,]\d+)?\s*%/g;
const DATE_KEYWORD_RE = /rechnungsdatum|(?<![a-zäöüß])datum/i;
const TOTAL_KEYWORD_RE = /summe|gesamt|total|zahlbetrag|brutto/i;
const INVOICE_NO_RE =
  /(?:\bRechnung(?:s)?[- ]?(?:Nr|nummer)|\bBeleg-?Nr|\bRe\.?-?Nr)\.?[ \t]*:?[ \t]*([A-Za-z0-9][A-Za-z0-9/_.-]*)/gi;
const DISCOUNT_RE = /rabatt|aktion|skonto|nachlass/i;
const DATE_ONLY_RE = /^\d{1,2}\.\d{1,2}\.(?:\d{2}|\d{4})$/;
const LETTER_RE = /\p{L}/gu;

const pad = (n: number) => String(n).padStart(2, '0');

function toIso(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

interface DateHit { iso: string; keyword: boolean }

function findDates(lines: string[], today: string): DateHit[] {
  const hits: DateHit[] = [];
  for (const line of lines) {
    for (const m of line.matchAll(DATE_RE)) {
      let iso: string | null;
      if (m[4] !== undefined) {
        iso = toIso(Number(m[4]), Number(m[5]), Number(m[6]));
      } else {
        const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
        iso = toIso(year, Number(m[2]), Number(m[1]));
      }
      if (iso === null || iso > today || iso < MIN_DATE) continue;
      const before = line.slice(Math.max(0, (m.index ?? 0) - 30), m.index);
      hits.push({ iso, keyword: DATE_KEYWORD_RE.test(before) });
    }
  }
  return hits;
}

function stripDates(line: string): string {
  return line.replace(DATE_RE, ' ');
}

/** All decimal amounts in a line, in reading order; dates and percentages are ignored. */
function amountsIn(line: string): Cents[] {
  const cleaned = stripDates(line).replace(PERCENT_RE, ' ');
  const out: Cents[] = [];
  for (const m of cleaned.matchAll(AMOUNT_RE)) {
    const c = parseAmount(m[0]);
    if (c !== null) out.push(c);
  }
  return out;
}

function rateOnLine(line: string, knownRates: number[]): number | null {
  for (const r of knownRates) {
    if (new RegExp(`(?<![\\d.,])${r}(?:[.,]0+)?\\s*%`).test(line)) return r;
  }
  return null;
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1;
const NO_AMOUNTS = { netCents: null, taxCents: null, grossCents: null };

/** Classify the amounts of a tax line; anything that does not add up stays null. */
function classify(amounts: Cents[], rate: number, grossTotal: Cents | null): Omit<ExtractedLine, 'taxRate'> {
  const gross = (g: number) => Math.round((g * rate) / (100 + rate));
  if (amounts.length === 3) {
    const [tax, net, g] = [...amounts].sort((a, b) => a - b);
    return near(net + tax, g) && near(gross(g), tax) ? { netCents: net, taxCents: tax, grossCents: g } : NO_AMOUNTS;
  }
  if (amounts.length === 2) {
    const [small, large] = [...amounts].sort((a, b) => a - b);
    if (near(gross(large), small)) return { netCents: large - small, taxCents: small, grossCents: large };
    if (near(Math.round((large * rate) / 100), small)) {
      return { netCents: large, taxCents: small, grossCents: large + small };
    }
    return NO_AMOUNTS;
  }
  if (amounts.length === 1 && grossTotal !== null) {
    const [a] = amounts;
    if (a === grossTotal) {
      const tax = gross(a);
      return { netCents: a - tax, taxCents: tax, grossCents: a };
    }
    if (near(gross(grossTotal), a)) {
      return { netCents: grossTotal - a, taxCents: a, grossCents: grossTotal };
    }
  }
  return NO_AMOUNTS;
}

function findSupplier(lines: string[]): string | null {
  for (const raw of lines) {
    const line = raw.trim();
    if ((line.match(LETTER_RE) ?? []).length < 3) continue;
    if (stripDates(line) !== line) continue;
    if (amountsIn(line).length > 0) continue;
    return line;
  }
  return null;
}

/**
 * Read receipt fields from recognised text with fixed rules. A field that cannot be
 * read is null; `lines` stays empty when no tax lines are found. Never throws.
 */
export function extractFields(text: string, today: string, knownRates: number[]): Extracted {
  const lines = text.split(/\r\n|\r|\n/);

  const dates = findDates(lines, today);
  const invoiceDate = (dates.find((d) => d.keyword) ?? dates[0])?.iso ?? null;

  let invoiceNo: string | null = null;
  for (const m of text.matchAll(INVOICE_NO_RE)) {
    const candidate = m[1].replace(/[.\-/_]+$/, '');
    // A label without a number is followed by another word or a date: not an invoice number.
    if (/\d/.test(candidate) && !DATE_ONLY_RE.test(candidate)) {
      invoiceNo = candidate;
      break;
    }
  }

  let grossTotalCents: Cents | null = null;
  for (const line of lines) {
    if (!TOTAL_KEYWORD_RE.test(line)) continue;
    for (const a of amountsIn(line)) if (grossTotalCents === null || a > grossTotalCents) grossTotalCents = a;
  }

  const classified: ExtractedLine[] = [];
  const unclassified = new Map<number, ExtractedLine>();
  for (const line of lines) {
    if (DISCOUNT_RE.test(line)) continue;
    const rate = rateOnLine(line, knownRates);
    if (rate === null) continue;
    const amounts = amountsIn(line);
    if (amounts.length === 0) continue;
    const entry = { taxRate: rate, ...classify(amounts, rate, grossTotalCents) };
    if (entry.grossCents === null) {
      if (!unclassified.has(rate)) unclassified.set(rate, entry);
    } else if (!classified.some((c) => c.taxRate === rate && c.netCents === entry.netCents
      && c.taxCents === entry.taxCents && c.grossCents === entry.grossCents)) {
      classified.push(entry);
    }
  }
  // Unreadable rows (e.g. item rows with a rate column) only stand in for a rate with no classified row.
  const taxLines = [...classified];
  for (const [rate, entry] of unclassified) if (!classified.some((c) => c.taxRate === rate)) taxLines.push(entry);

  return { supplier: findSupplier(lines), invoiceDate, invoiceNo, lines: taxLines, grossTotalCents };
}

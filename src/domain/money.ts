import type { Cents, Lang, Line } from './types';

type Amounts = Pick<Line, 'netCents' | 'taxCents' | 'grossCents'>;

const NBSP = ' ';
// Whitespace variants people type or paste as thousands separators.
const SPACES = '   ';
const CURRENCY = /€|\beur\b/gi;
// Integer part: plain digits, or groups of three joined by one consistent separator.
const INT_PLAIN = /^\d+$/;
const INT_GROUPED = new RegExp(`^\\d{1,3}(?:([.${SPACES}])\\d{3})+$`);

/** Round half away from zero so negative amounts mirror positive ones. */
function roundSym(x: number): number {
  return x < 0 ? -Math.round(-x) : Math.round(x);
}

function isValidInt(s: string): boolean {
  if (INT_PLAIN.test(s)) return true;
  const m = INT_GROUPED.exec(s);
  if (!m) return false;
  // Backreference-like check: every separator must equal the first one.
  return s.split(m[1]).every((g, i) => (i === 0 ? /^\d{1,3}$/ : /^\d{3}$/).test(g));
}

/**
 * Parse user input such as "1.234,56", "1234.56", "286,40 €", "EUR 12,-" or "12"
 * into cents. A plain integer means whole euros. Returns null for anything
 * ambiguous or unreadable (never 0).
 */
export function parseAmount(text: string): Cents | null {
  let s = text.replace(CURRENCY, ' ').trim();
  let negative = false;
  if (s.startsWith('-')) {
    negative = true;
    s = s.slice(1).trim();
  }
  // "12,-" / "12,--" / "12.-" means whole euros.
  s = s.replace(/([,.])[-–]{1,2}$/, '$1' + '00');
  if (s === '') return null;

  let intPart: string;
  let frac = '';
  const commaCount = s.split(',').length - 1;
  if (commaCount > 1) return null;
  if (commaCount === 1) {
    [intPart, frac] = s.split(',');
  } else {
    const dots = s.split('.');
    if (dots.length === 2 && /^\d{1,2}$/.test(dots[1])) {
      [intPart, frac] = dots;
    } else {
      intPart = s;
    }
  }
  if (!isValidInt(intPart)) return null;
  if (frac !== '' && !/^\d{1,2}$/.test(frac)) return null;
  if (commaCount === 1 && frac === '') return null;

  const euros = Number(intPart.replace(new RegExp(`[.${SPACES}]`, 'g'), ''));
  const cents = euros * 100 + Number(frac.padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(cents)) return null;
  return negative ? -cents : cents;
}

/** de: "1.234,56 €", ru: "1 234,56 €" (non-breaking spaces). Negative: "-1.234,56 €". */
export function formatCents(c: Cents, lang: Lang): string {
  const abs = Math.abs(c);
  const euros = Math.floor(abs / 100).toString();
  const cents = (abs % 100).toString().padStart(2, '0');
  const sep = lang === 'de' ? '.' : NBSP;
  const grouped = euros.replace(/\B(?=(\d{3})+$)/g, sep);
  return `${c < 0 ? '-' : ''}${grouped},${cents}${NBSP}€`;
}

/** net = round(gross / (1 + rate/100)); tax = gross - net. */
export function fromGross(grossCents: Cents, taxRate: number): Amounts {
  const netCents = roundSym(grossCents / (1 + taxRate / 100));
  return { netCents, taxCents: grossCents - netCents, grossCents };
}

/** tax = round(net * rate/100); gross = net + tax. */
export function fromNet(netCents: Cents, taxRate: number): Amounts {
  const taxCents = roundSym((netCents * taxRate) / 100);
  return { netCents, taxCents, grossCents: netCents + taxCents };
}

/** ok when |net + tax - gross| <= 1 cent. */
export function checkLine(l: Line): { ok: boolean; diffCents: number } {
  const diffCents = l.netCents + l.taxCents - l.grossCents;
  return { ok: Math.abs(diffCents) <= 1, diffCents };
}

export function sumLines(lines: Line[]): { netCents: Cents; taxCents: Cents; grossCents: Cents } {
  return lines.reduce(
    (a, l) => ({
      netCents: a.netCents + l.netCents,
      taxCents: a.taxCents + l.taxCents,
      grossCents: a.grossCents + l.grossCents,
    }),
    { netCents: 0, taxCents: 0, grossCents: 0 },
  );
}

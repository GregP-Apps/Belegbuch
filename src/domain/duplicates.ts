import type { Cents, Receipt } from './types';

/** Compare suppliers ignoring case, whitespace and punctuation. */
function normSupplier(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/** Most recent non-deleted, non-draft receipt of the same supplier: its first line's category and rate. */
export function suggestFromHistory(
  supplier: string,
  history: Receipt[],
): { categoryId: string; taxRate: number } | null {
  const key = normSupplier(supplier);
  if (key === '') return null;
  const matches = history
    .filter((r) => r.deletedAt === null && r.status !== 'draft' && r.lines.length > 0 && normSupplier(r.supplier) === key)
    .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || b.createdAt.localeCompare(a.createdAt));
  const first = matches[0]?.lines[0];
  return first ? { categoryId: first.categoryId, taxRate: first.taxRate } : null;
}

/** Existing receipt with the same supplier, invoice date and total gross (drafts count, deleted do not). */
export function possibleDuplicate(
  candidate: { supplier: string; invoiceDate: string; grossCents: Cents },
  existing: Receipt[],
): Receipt | null {
  const key = normSupplier(candidate.supplier);
  if (key === '') return null;
  return (
    existing.find(
      (r) =>
        r.deletedAt === null &&
        r.invoiceDate === candidate.invoiceDate &&
        normSupplier(r.supplier) === key &&
        r.lines.reduce((sum, l) => sum + l.grossCents, 0) === candidate.grossCents,
    ) ?? null
  );
}

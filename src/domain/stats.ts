import type { Cents, Receipt, Stats, StatsOptions, Totals } from './types';

const emptyTotals = (): Totals => ({ total: 0, byPayer: {}, byCategory: {}, byYear: {} });

function add(map: Record<string, Cents>, key: string, cents: Cents): void {
  map[key] = (map[key] ?? 0) + cents;
}

/**
 * Sums what was paid, per property, payer, category (per line) and year
 * (of paymentDate). Drafts and deleted receipts never count. Statistics only.
 */
export function computeStats(receipts: Receipt[], o: StatsOptions): Stats {
  const stats: Stats = { all: emptyTotals(), byProperty: {}, uncheckedCount: 0, receiptCount: 0 };

  for (const r of receipts) {
    if (r.deletedAt || r.status === 'draft') continue;
    if (o.from && r.paymentDate < o.from) continue;
    if (o.to && r.paymentDate > o.to) continue;
    if (r.status === 'unchecked') {
      stats.uncheckedCount++;
      if (o.onlyChecked) continue;
    }

    stats.receiptCount++;
    const year = r.paymentDate.slice(0, 4);
    const prop = (stats.byProperty[r.propertyId] ??= emptyTotals());
    for (const l of r.lines) {
      const cents = o.basis === 'net' ? l.netCents : l.grossCents;
      for (const t of [stats.all, prop]) {
        t.total += cents;
        add(t.byPayer, r.payerId, cents);
        add(t.byCategory, l.categoryId, cents);
        add(t.byYear, year, cents);
      }
    }
  }
  return stats;
}

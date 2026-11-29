export type Lang = 'de' | 'ru';

/** Money is always whole euro cents. */
export type Cents = number;

export interface Line {
  netCents: Cents;
  taxRate: number;
  taxCents: Cents;
  grossCents: Cents;
  categoryId: string;
  label?: string;
}

export type Role = 'admin' | 'member';
export type Status = 'draft' | 'unchecked' | 'checked';

export interface User { id: string; name: string; role: Role; lang: Lang }
export interface Payer { id: string; name: string; active: boolean }
export interface Property { id: string; name: string; address: string; active: boolean }
export interface Category {
  id: string; nameDe: string; nameRu: string; bookingClass: string; active: boolean; sort: number;
}
export interface FileRef { id: string; path: string; mime: string; name: string }

export interface Receipt {
  id: string; seqNo: number; supplier: string; invoiceDate: string; invoiceNo: string;
  propertyId: string; payerId: string; paymentDate: string;
  paymentMethod: '' | 'cash' | 'card' | 'transfer'; note: string;
  status: Status; lines: Line[]; files: FileRef[];
  createdBy: string; createdAt: string; updatedBy: string; updatedAt: string;
  deletedAt: string | null;
}
export type ReceiptInput = Omit<
  Receipt,
  'id' | 'seqNo' | 'files' | 'createdBy' | 'createdAt' | 'updatedBy' | 'updatedAt' | 'deletedAt'
>;

export interface AuditEntry {
  at: string; userId: string;
  action: 'create' | 'update' | 'check' | 'uncheck' | 'delete';
  changes: Record<string, [unknown, unknown]>;
}
export interface Doc {
  id: string; propertyId: string; title: string;
  kind: 'lease' | 'purchase' | 'authority' | 'plan' | 'insurance' | 'other';
  date: string; note: string; file: FileRef;
}
export interface ReceiptFilter {
  propertyId?: string; payerId?: string; categoryId?: string;
  from?: string; to?: string; status?: Status; text?: string;
}

export interface StatsOptions {
  basis: 'gross' | 'net';
  onlyChecked: boolean;
  /** Inclusive ISO date, compared against paymentDate. */
  from?: string;
  /** Inclusive ISO date, compared against paymentDate. */
  to?: string;
}
/** Sums of what was paid; every breakdown adds up to `total`. */
export interface Totals {
  total: Cents;
  byPayer: Record<string, Cents>;
  byCategory: Record<string, Cents>;
  byYear: Record<string, Cents>;
}
export interface Stats {
  all: Totals;
  byProperty: Record<string, Totals>;
  /** Unchecked receipts in the date range (excluded from sums when onlyChecked). */
  uncheckedCount: number;
  /** Receipts that contribute to the sums. */
  receiptCount: number;
}

import type {
  AuditEntry, Category, Doc, FileRef, Lang, Line, Payer, Property, Receipt, ReceiptInput, Role, Status,
  User,
} from '../domain/types';

/** Row shapes as PostgREST returns them (snake_case, empty values as null). */
export interface ProfileRow { id: string; name: string; role: Role; lang: Lang }
export interface PayerRow { id: string; name: string; active: boolean }
export interface PropertyRow { id: string; name: string; address: string; active: boolean }
export interface CategoryRow {
  id: string; name_de: string; name_ru: string; booking_class: string; active: boolean; sort: number;
}
export interface LineRow {
  pos?: number; net_cents: number; tax_rate: number | string; tax_cents: number; gross_cents: number;
  /** Null only on a draft whose category is not chosen yet. */
  category_id: string | null; label: string;
}
export interface FileRow { pos?: number; id: string; path: string; mime: string; name: string }
export interface ReceiptRow {
  id: string; seq_no: number; supplier: string; invoice_date: string | null; invoice_no: string;
  property_id: string | null; payer_id: string | null; payment_date: string | null;
  payment_method: Receipt['paymentMethod']; note: string; status: Status;
  created_by: string; created_at: string; updated_by: string; updated_at: string;
  deleted_at: string | null;
  receipt_lines?: LineRow[] | null; receipt_files?: FileRow[] | null;
}
export interface DocRow {
  id: string; property_id: string; title: string; kind: Doc['kind']; doc_date: string | null;
  note: string; file_path: string; file_mime: string; file_name: string;
}
export interface AuditRow {
  at: string; user_id: string | null; action: AuditEntry['action']; changes: AuditEntry['changes'] | null;
}

const byPos = <T extends { pos?: number }>(a: T, b: T) => (a.pos ?? 0) - (b.pos ?? 0);

export const userFromRow = (r: ProfileRow): User => ({ id: r.id, name: r.name, role: r.role, lang: r.lang });
export const payerFromRow = (r: PayerRow): Payer => ({ id: r.id, name: r.name, active: r.active });
export const propertyFromRow = (r: PropertyRow): Property => (
  { id: r.id, name: r.name, address: r.address ?? '', active: r.active });
export const categoryFromRow = (r: CategoryRow): Category => ({
  id: r.id, nameDe: r.name_de, nameRu: r.name_ru, bookingClass: r.booking_class ?? '',
  active: r.active, sort: r.sort,
});
export const categoryToRow = (c: Omit<Category, 'id'> & { id: string }): CategoryRow => ({
  id: c.id, name_de: c.nameDe, name_ru: c.nameRu, booking_class: c.bookingClass, active: c.active, sort: c.sort,
});

export function lineFromRow(r: LineRow): Line {
  const line: Line = {
    netCents: Number(r.net_cents), taxRate: Number(r.tax_rate), taxCents: Number(r.tax_cents),
    grossCents: Number(r.gross_cents), categoryId: r.category_id ?? '',
  };
  if (r.label) line.label = r.label;
  return line;
}

export const lineToRow = (l: Line): Omit<LineRow, 'pos'> => ({
  net_cents: l.netCents, tax_rate: l.taxRate, tax_cents: l.taxCents, gross_cents: l.grossCents,
  category_id: l.categoryId || null, label: l.label ?? '',
});

export const fileFromRow = (r: FileRow): FileRef => ({ id: r.id, path: r.path, mime: r.mime, name: r.name });

export function receiptFromRow(r: ReceiptRow): Receipt {
  return {
    id: r.id, seqNo: Number(r.seq_no), supplier: r.supplier,
    invoiceDate: r.invoice_date ?? '', invoiceNo: r.invoice_no,
    propertyId: r.property_id ?? '', payerId: r.payer_id ?? '', paymentDate: r.payment_date ?? '',
    paymentMethod: r.payment_method, note: r.note, status: r.status,
    lines: [...(r.receipt_lines ?? [])].sort(byPos).map(lineFromRow),
    files: [...(r.receipt_files ?? [])].sort(byPos).map(fileFromRow),
    createdBy: r.created_by, createdAt: r.created_at, updatedBy: r.updated_by, updatedAt: r.updated_at,
    deletedAt: r.deleted_at,
  };
}

/**
 * The `payload` argument of the database functions create_receipt / update_receipt.
 * Empty ids and dates become null (the database has no empty strings for them).
 */
export function receiptPayload(input: ReceiptInput): Record<string, unknown> {
  return {
    supplier: input.supplier,
    invoice_date: input.invoiceDate || null,
    invoice_no: input.invoiceNo,
    property_id: input.propertyId || null,
    payer_id: input.payerId || null,
    payment_date: input.paymentDate || null,
    payment_method: input.paymentMethod,
    note: input.note,
    status: input.status,
    lines: input.lines.map(lineToRow),
  };
}

/** Payload of create_receipt: the fields plus the client-chosen id and the already uploaded files. */
export function createReceiptPayload(
  input: ReceiptInput, id: string, files: Omit<FileRef, 'id'>[],
): Record<string, unknown> {
  return { ...receiptPayload(input), id, files };
}

export const docFromRow = (r: DocRow): Doc => ({
  id: r.id, propertyId: r.property_id, title: r.title, kind: r.kind, date: r.doc_date ?? '', note: r.note,
  file: { id: r.id, path: r.file_path, mime: r.file_mime, name: r.file_name },
});

export function docToRow(id: string, d: Omit<Doc, 'id' | 'file'>, file: Omit<FileRef, 'id'>): DocRow {
  return {
    id, property_id: d.propertyId, title: d.title, kind: d.kind, doc_date: d.date || null, note: d.note,
    file_path: file.path, file_mime: file.mime, file_name: file.name,
  };
}

export const auditFromRow = (r: AuditRow): AuditEntry => ({
  at: r.at, userId: r.user_id ?? '', action: r.action, changes: r.changes ?? {},
});
